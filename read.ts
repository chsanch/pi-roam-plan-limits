// Reads one provider's limits. An HTTP key lives in this call only; Vibe's own process keeps its sign-in. Nothing here
// logs a credential, stores it or puts it in an error.
import type { EpochMs, ThingId } from "@earendil-works/pi-roam/v1";
import type { Problem, ProviderLimits } from "./contract.ts";
import { ReadProblem } from "./problem.ts";
import { SOURCES } from "./providers.ts";

/** How long a provider may take. */
const TIMEOUT_MS = 15_000;

/** A provider as the session holds it. */
export type Provider = {
	readonly thing: ThingId;
	readonly name: string;
	/** pi-ai's id of it. */
	readonly type: string;
	readonly method: "api_key" | "oauth";
	/** Its key for one request; `undefined`: none given. */
	readonly key: (signal: AbortSignal) => Promise<string | undefined>;
};

/** `provider`'s limits now, read with `request`; what went wrong as its `problem`. Never throws. */
export async function readLimits(
	provider: Provider,
	request: typeof fetch,
	env: NodeJS.ProcessEnv = process.env,
): Promise<ProviderLimits> {
	const answer = (windows: ProviderLimits["windows"], problem: Problem | null): ProviderLimits => {
		const now = Date.now() as EpochMs;
		return { provider: provider.thing, name: provider.name, windows, readAt: now, triedAt: now, problem };
	};
	const source = SOURCES[provider.type];
	if (source === undefined || (source.planOnly === true && provider.method !== "oauth")) {
		return answer([], "unsupported");
	}
	try {
		const signal = AbortSignal.timeout(TIMEOUT_MS);
		if (source.read !== undefined) {
			// An external reader such as vibe-acp owns its authentication; no placeholder or key is sent anywhere.
			return answer(source.windows(await source.read(signal, env)), null);
		}
		const key = await provider.key(signal);
		if (key === undefined) return answer([], "refused");
		const response = await request(source.url, {
			headers: { Accept: "application/json", Authorization: `Bearer ${key}`, ...source.headers?.(key) },
			redirect: "error",
			signal,
		});
		if (response.status === 401 || response.status === 403) {
			await response.body?.cancel();
			return answer([], "refused");
		}
		if (!response.ok) {
			await response.body?.cancel();
			return answer([], "unreachable");
		}
		return answer(source.windows(await response.json()), null);
	} catch (error) {
		// The error may quote the request: only its already-classified kind, or that it failed, is told.
		return answer([], error instanceof ReadProblem ? error.problem : "unreachable");
	}
}
