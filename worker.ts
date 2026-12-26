// On a session's worker: asks each model provider its agents may use for the plan's limits, with the auth a model
// request would get (`authorize`, as the agent), and hands them to the server. No model is called: no tokens are spent.
import { BACKGROUND_CONTEXT, defineFacet, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { admitBySessionAccess, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { HeldThings, type InterfaceHeld } from "@earendil-works/pi-roam/v1/worker/harness";
import { LimitsIntake, LimitsReader } from "./contract.ts";
import { type Provider, readLimits } from "./read.ts";

/** The shortest time between two readings, whoever asks. */
const GAP_MS = 20_000;

export default defineFacet((host) => {
	let last = 0;
	let running: Promise<unknown> | undefined;
	host.serve(
		LimitsReader,
		(_params, _principal, _admitted, self) => {
			const held = self.registry(HeldThings);
			const runtime = self.registry(WorkerRuntime);
			return {
				refresh: async () => {
					if (running === undefined && Date.now() - last < GAP_MS) return null;
					// As the worker, not as who asked: a reading serves every page, whoever leaves meanwhile.
					running ??= runtime.value.host
						.root(async (ctx) => {
							const providers = providersOf([...(held.value?.things.values() ?? [])].flat());
							if (providers.length === 0) return;
							last = Date.now();
							const read = await Promise.all(providers.map((provider) => readLimits(provider, fetch)));
							await (await ctx.get(LimitsIntake, {})).put({ providers: read }, ctx);
						}, BACKGROUND_CONTEXT)
						.finally(() => {
							running = undefined;
						});
					await running;
					return null;
				},
			};
		},
		{ admit: admitBySessionAccess(LimitsReader) },
	);
});

/** The model providers among `things` the agents may use, each once. */
function providersOf(things: readonly { readonly thing: string; readonly implements: string }[]): Provider[] {
	const found = new Map<string, Provider>();
	for (const each of things) {
		if (each.implements !== ModelProvider.name) continue;
		// It implements the interface, so its reference is the interface's.
		const { thing, ref, granted } = each as unknown as InterfaceHeld<typeof ModelProvider>;
		if (!granted.has("use") || ref.state.value.kind !== "live") continue;
		const info = ref.info.value;
		found.set(thing, {
			thing,
			name: info.providerName,
			type: info.providerType,
			method: info.method,
			key: async (signal) => (await ref.authorize?.({}, withAbortSignal(signal, BACKGROUND_CONTEXT)))?.auth.apiKey,
		});
	}
	return [...found.values()];
}
