// What is read of each provider's answer, what a failure says, how readings join, and who may see them.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { EpochMs, ThingId } from "@earendil-works/pi-roam/v1";
import type { LimitWindow, ProviderLimits } from "../contract.ts";
import { merged } from "../merge.ts";
import { ReadProblem } from "../problem.ts";
import { SOURCES } from "../providers.ts";
import { type Provider, readLimits } from "../read.ts";
import { levelOf, percentAt, selectedFirst, shownWindow } from "../summary.ts";

const RESET = "2027-01-18T00:00:00Z";
const AT = Date.parse(RESET);

const provider = (type: string, method: Provider["method"] = "oauth"): Provider => ({
	thing: "p1" as ThingId,
	name: type,
	type,
	method,
	key: async () => "secret-key",
});
const answering =
	(status: number, body: unknown): typeof fetch =>
	async () =>
		Response.json(body, { status });

it("reads OpenCode Go's three windows", () => {
	const one = (percent: number) => ({ status: "ok", percent, resetsAt: RESET });
	assert.deepEqual(
		SOURCES["opencode-go"]!.windows({ usage: { rolling: one(99), weekly: one(50), monthly: one(24) } }),
		[
			{ span: "5h", percent: 99, resetsAt: AT },
			{ span: "week", percent: 50, resetsAt: AT },
			{ span: "month", percent: 24, resetsAt: AT },
		],
	);
});

it("reads Codex's windows by their length", () => {
	const one = (used_percent: number, limit_window_seconds: number) => ({
		used_percent,
		limit_window_seconds,
		reset_at: AT / 1000,
	});
	assert.deepEqual(
		SOURCES["openai-codex"]!.windows({
			rate_limit: { primary_window: one(15, 18_000), secondary_window: one(2, 604_800) },
		}),
		[
			{ span: "5h", percent: 15, resetsAt: AT },
			{ span: "week", percent: 2, resetsAt: AT },
		],
	);
});

it("reads Anthropic's windows, leaving out one it doesn't give", () => {
	assert.deepEqual(
		SOURCES.anthropic!.windows({ five_hour: { utilization: 31.9, resets_at: RESET }, seven_day: null }),
		[{ span: "5h", percent: 31, resetsAt: AT }],
	);
});

it("reads Mistral's API month with its amounts, rounded down so that 100% means used up", () => {
	const budget = { usage_percentage: 99.9, initial_budget: 20, currency: "EUR", reset_at: RESET };
	assert.deepEqual(SOURCES.mistral!.windows({ api_budget: budget, vibe_budget: { usage_percentage: 1 } }), [
		{ span: "api-month", percent: 99, resetsAt: AT, amount: { used: "19.98", of: "20.00", currency: "EUR" } },
	]);
});

it("reads Mistral Vibe's camelCase and snake_case windows from its ACP account", () => {
	const expected = [
		{ span: "week", percent: 42, resetsAt: AT },
		{ span: "month", percent: 87, resetsAt: AT },
	];
	const camel = {
		usagePercentage: 87.9,
		resetAt: RESET,
		paygEnabled: false,
		windows: [{ name: "week", usagePercentage: 42.9, resetsAt: RESET }],
	};
	assert.deepEqual(SOURCES["mistral-vibe"]!.windows({ status: "ready", budget: camel }), expected);
	const snake = {
		usage_percentage: 87.9,
		reset_at: RESET,
		payg_enabled: false,
		windows: [{ name: "week", usage_percentage: 42.9, resets_at: RESET }],
	};
	assert.deepEqual(SOURCES["mistral-vibe"]!.windows({ status: "ready", budget: snake }), expected);
});

it("distinguishes Vibe's refused sign-in, missing allowance and unavailable account", () => {
	const cases = [
		["missing_key", "refused"],
		["unauthorized", "refused"],
		["ready", "unsupported"],
		["unavailable", "unreachable"],
	] as const;
	for (const [status, problem] of cases) {
		assert.throws(
			() => SOURCES["mistral-vibe"]!.windows({ status, budget: null }),
			(error) => {
				assert.ok(error instanceof ReadProblem);
				assert.equal(error.problem, problem);
				return true;
			},
		);
	}
});

it("says a problem, never a number or the key, when a provider doesn't answer as expected", async () => {
	const read = async (request: typeof fetch) => {
		const row = await readLimits(provider("opencode-go"), request);
		assert.ok(!JSON.stringify(row).includes("secret-key"));
		return { problem: row.problem, windows: row.windows };
	};
	assert.deepEqual(await read(answering(403, {})), { problem: "refused", windows: [] });
	assert.deepEqual(await read(answering(500, {})), { problem: "unreachable", windows: [] });
	assert.deepEqual(await read(answering(200, { other: 1 })), { problem: "unreachable", windows: [] });
	assert.deepEqual(
		await read(async () => {
			throw new Error("secret-key");
		}),
		{ problem: "unreachable", windows: [] },
	);
});

it("asks nothing of a provider it doesn't know, or of a plan's address with an API key", async () => {
	let asked = 0;
	const request: typeof fetch = async () => {
		asked++;
		return Response.json({});
	};
	assert.equal((await readLimits(provider("other"), request)).problem, "unsupported");
	assert.equal((await readLimits(provider("anthropic", "api_key"), request)).problem, "unsupported");
	assert.equal(asked, 0);
});

const row = (change: object) =>
	({
		provider: "p1",
		name: "A",
		windows: [{ span: "5h", percent: 80, resetsAt: 1_000 }],
		readAt: 1,
		triedAt: 1,
		problem: null,
		...change,
	}) as ProviderLimits;

it("keeps the last windows and their time when a provider doesn't answer, none when it refuses", () => {
	const failed = row({ windows: [], readAt: 5, triedAt: 5, problem: "unreachable" });
	assert.deepEqual(merged([row({})], [failed], 5, new Set()), [row({ triedAt: 5, problem: "unreachable" })]);
	const refused = row({ windows: [], readAt: 5, triedAt: 5, problem: "refused" });
	assert.deepEqual(merged([row({})], [refused], 5, new Set()), [refused]);
});

it("drops a provider removed from its row, known or read, and keeps a known one the reading lacks", () => {
	const known = [
		row({ provider: "p1", name: "A" }),
		row({ provider: "p2", name: "B" }),
		row({ provider: "p3", name: "C" }),
	];
	const read = [row({ provider: "p2", name: "B", triedAt: 5 }), row({ provider: "p4", name: "D" })];
	const rows = merged(known, read, 5, new Set(["p3", "p4"]));
	assert.deepEqual(
		rows.map((each) => each.provider),
		["p1", "p2"],
	);
	assert.equal(rows.find((each) => each.provider === "p2")?.triedAt, 5);
});

const window = (span: LimitWindow["span"], percent: number, resetsAt: number | null = 1_000): LimitWindow => ({
	span,
	percent,
	resetsAt: resetsAt as EpochMs | null,
});

it("shows the shortest window, or the fullest one from 75% when it is fuller", () => {
	const shown = (windows: readonly LimitWindow[], now = 999) => shownWindow(row({ windows }), now);
	// The shortest window, whichever order the row lists them in.
	assert.deepEqual(shown([window("5h", 4), window("week", 11)]), { name: "A", span: "5h", percent: 4 });
	assert.deepEqual(shown([window("week", 11), window("5h", 4)]), { name: "A", span: "5h", percent: 4 });
	// A longer window at 75% or more and fuller takes its place; exactly 75 counts and 74 doesn't.
	assert.deepEqual(shown([window("5h", 5), window("week", 98)]), { name: "A", span: "week", percent: 98 });
	assert.deepEqual(shown([window("5h", 5), window("week", 75)]), { name: "A", span: "week", percent: 75 });
	assert.deepEqual(shown([window("5h", 5), window("week", 74)]), { name: "A", span: "5h", percent: 5 });
	// One not fuller than the shortest doesn't, however full it is.
	assert.deepEqual(shown([window("5h", 80), window("week", 76)]), { name: "A", span: "5h", percent: 80 });
	// A week that started again since it was read is at 0%, so it doesn't win.
	assert.deepEqual(shown([window("5h", 5), window("week", 98, 500)]), { name: "A", span: "5h", percent: 5 });
	// Of the windows a provider has, the shortest among month and api-month.
	assert.deepEqual(shown([window("api-month", 3)]), { name: "A", span: "api-month", percent: 3 });
	assert.deepEqual(shown([window("api-month", 20), window("month", 10)]), {
		name: "A",
		span: "month",
		percent: 10,
	});
	assert.equal(shownWindow(undefined, 0), undefined);
	assert.equal(shown([]), undefined);
});

it("keeps percentAt's reset rule and leaves the row as it was", () => {
	const windows = [window("5h", 80), window("week", 20)];
	const before = structuredClone(windows);
	assert.deepEqual(shownWindow(row({}), 999), { name: "A", span: "5h", percent: 80 });
	assert.deepEqual(shownWindow(row({}), 1_000), { name: "A", span: "5h", percent: 0 });
	assert.equal(percentAt(window("5h", 80), 1_000), 0);
	shownWindow(row({ windows }), 999);
	assert.deepEqual(windows, before);
	assert.deepEqual([74, 75, 89, 90].map(levelOf), ["neutral", "warning", "warning", "negative"]);
});

it("puts the selected provider first, leaving the others in order and the input unchanged", () => {
	const rows = [
		row({ provider: "p1", name: "A" }),
		row({ provider: "p2", name: "B" }),
		row({ provider: "p3", name: "C" }),
	];
	const names = (list: readonly ProviderLimits[]) => list.map((each) => each.name);
	assert.deepEqual(names(selectedFirst(rows, "p2")), ["B", "A", "C"]);
	assert.deepEqual(names(selectedFirst(rows, "p3")), ["C", "A", "B"]);
	assert.deepEqual(names(selectedFirst(rows, "missing")), ["A", "B", "C"]);
	assert.deepEqual(names(selectedFirst(rows, undefined)), ["A", "B", "C"]);
	assert.deepEqual(names(rows), ["A", "B", "C"]);
});
