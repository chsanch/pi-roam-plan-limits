// How each provider says how much of its plan is used. Each HTTP address is fixed here, so a credential only ever goes
// to the provider it belongs to. Mistral Vibe instead asks its own local vibe-acp: its sign-in never enters this plugin.
// OpenCode Go and Mistral document their HTTP endpoints; Codex's and Anthropic's are those their own command-line tools
// ask, undocumented: they may change, and then show as a problem, never as a number.
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { LimitWindow } from "./contract.ts";
import { ReadProblem } from "./problem.ts";
import { readVibeAccount } from "./vibe.ts";

type SourceBase = {
	/** Works only with a plan's sign-in, not with an API key. */
	readonly planOnly?: boolean;
	readonly windows: (answer: unknown) => LimitWindow[];
};

/** A provider's usage request, and its answer as windows (throws when the answer isn't as expected). */
export type Source = SourceBase &
	(
		| {
				readonly url: string;
				readonly headers?: (key: string) => Record<string, string>;
				readonly read?: never;
		  }
		| {
				readonly url?: never;
				readonly headers?: never;
				readonly read: (signal: AbortSignal, env: NodeJS.ProcessEnv) => Promise<unknown>;
		  }
	);

/** By pi-ai's provider id. */
export const SOURCES: Readonly<Record<string, Source>> = {
	anthropic: {
		url: "https://api.anthropic.com/api/oauth/usage",
		planOnly: true,
		headers: () => ({ "anthropic-beta": "oauth-2025-04-20" }),
		windows: (answer) =>
			present([
				window("5h", get(answer, "five_hour"), "utilization", "resets_at"),
				window("week", get(answer, "seven_day"), "utilization", "resets_at"),
			]),
	},
	"openai-codex": {
		url: "https://chatgpt.com/backend-api/wham/usage",
		planOnly: true,
		headers: (key) => ({ "ChatGPT-Account-Id": codexAccount(key) }),
		windows: (answer) => {
			const limits = get(answer, "rate_limit");
			return present(
				["primary_window", "secondary_window"].map((name) => {
					const found = get(limits, name);
					const span = spanOf(get(found, "limit_window_seconds"));
					return span === undefined ? undefined : window(span, found, "used_percent", "reset_at");
				}),
			);
		},
	},
	"opencode-go": {
		url: "https://opencode.ai/inference/go/v1/usage",
		windows: (answer) => {
			const usage = get(answer, "usage");
			return present([
				window("5h", get(usage, "rolling"), "percent", "resetsAt"),
				window("week", get(usage, "weekly"), "percent", "resetsAt"),
				window("month", get(usage, "monthly"), "percent", "resetsAt"),
			]);
		},
	},
	mistral: {
		url: "https://api.mistral.ai/v1/billing/budget",
		// What Pi uses counts toward the API's budget; Vibe's is another one.
		windows: (answer) => {
			const budget = get(answer, "api_budget");
			const month = window("api-month", budget, "usage_percentage", "reset_at");
			if (month === undefined) throw new Error("no budget");
			const of = Number(get(budget, "initial_budget"));
			const currency = get(budget, "currency");
			if (!Number.isFinite(of) || typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) return [month];
			const used = (of * Number(get(budget, "usage_percentage"))) / 100;
			return [{ ...month, amount: { used: used.toFixed(2), of: of.toFixed(2), currency } }];
		},
	},
	"mistral-vibe": {
		read: readVibeAccount,
		windows: (answer) => {
			const status = get(answer, "status");
			if (status === "missing_key" || status === "unauthorized") throw new ReadProblem("refused");
			const budget = get(answer, "budget");
			if (budget === undefined || budget === null) {
				throw new ReadProblem(status === "ready" ? "unsupported" : "unreachable");
			}
			const windows = get(budget, "windows");
			const week = Array.isArray(windows) ? windows.find((each) => get(each, "name") === "week") : undefined;
			const weekly =
				window("week", week, "usagePercentage", "resetsAt") ??
				window("week", week, "usage_percentage", "resets_at");
			const monthly =
				window("month", budget, "usagePercentage", "resetAt") ??
				window("month", budget, "usage_percentage", "reset_at");
			return present([weekly, monthly]);
		},
	},
};

/** `value[name]`, `undefined` where there is none. */
function get(value: unknown, name: string): unknown {
	return typeof value === "object" && value !== null ? (value as Record<string, unknown>)[name] : undefined;
}

/** The windows there are; an answer with none isn't one this plugin understands. */
function present(windows: readonly (LimitWindow | undefined)[]): LimitWindow[] {
	const found = windows.filter((each) => each !== undefined);
	if (found.length === 0) throw new Error("no limits in the answer");
	return found;
}

/** The window `value` says, `undefined` without a percentage. Rounded down: 100 means used up. */
function window(
	span: LimitWindow["span"],
	value: unknown,
	percentName: string,
	resetName: string,
): LimitWindow | undefined {
	const given = get(value, percentName);
	if (given === undefined || given === null || given === "") return undefined;
	const percent = Number(given);
	if (!Number.isFinite(percent)) return undefined;
	return { span, percent: Math.floor(Math.min(Math.max(percent, 0), 100)), resetsAt: timeOf(get(value, resetName)) };
}

/** A time given in Unix seconds or ISO 8601. */
function timeOf(value: unknown): EpochMs | null {
	const at = typeof value === "number" ? value * 1000 : typeof value === "string" ? Date.parse(value) : Number.NaN;
	return Number.isFinite(at) ? (Math.round(at) as EpochMs) : null;
}

/** Codex says its windows' lengths, not their names. */
function spanOf(seconds: unknown): LimitWindow["span"] | undefined {
	if (typeof seconds !== "number") return undefined;
	const hours = seconds / 3600;
	if (hours <= 24) return "5h";
	return hours <= 24 * 8 ? "week" : "month";
}

/** The ChatGPT account a Codex token is for, from its own claims. */
function codexAccount(token: string): string {
	const claims: unknown = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
	const account = get(get(claims, "https://api.openai.com/auth"), "chatgpt_account_id");
	if (typeof account !== "string") throw new Error("no account in the sign-in");
	return account;
}
