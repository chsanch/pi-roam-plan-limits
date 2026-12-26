// The limits as last read, kept in memory (a restart reads them again): sessions' workers hand them over, the owner
// sees them.
import {
	allow,
	type Ctx,
	constant,
	contribute,
	defineFacet,
	deny,
	type EpochMs,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, Things } from "@earendil-works/pi-roam/v1/server";
import { Limits, LimitsIntake, type ProviderLimits } from "./contract.ts";
import { merged } from "./merge.ts";
import { limitsPlugin } from "./plugin.ts";

/** The limits now: the keeper below is the one contributor. */
const Known = limitsPlugin.registry<readonly ProviderLimits[], readonly ProviderLimits[]>("known", { version: 1 });

export default defineFacet((host) => {
	let put: (read: readonly ProviderLimits[], ctx: Ctx<PiRoamPrincipal>) => Promise<void> = async () => {};
	host.serve(Known, { compose: (table) => table[0]?.value ?? [] });
	contribute(host, limitsPlugin.id("keeper"), (keeper) => {
		const known = keeper.writable<readonly ProviderLimits[]>([]);
		keeper.contribute(Known, known);
		put = async (read, ctx) => {
			const things = await ctx.get(Things, {});
			const ids = new Set([...known.value, ...read].map((row) => row.provider));
			const removed = new Set<string>();
			await Promise.all(
				[...ids].map(async (thing) => {
					if ((await things.kindOf({ thing }, ctx)) === null) removed.add(thing);
				}),
			);
			known.set(merged(known.value, read, Date.now() as EpochMs, removed));
		};
	});
	host.serve(
		Limits,
		(_params, _principal, _admitted, self) => {
			const known = self.registry(Known);
			return { providers: self.derive([known], ([rows]) => [...rows]) };
		},
		{ admit: admitOwner },
	);
	host.serve(
		LimitsIntake,
		() => ({
			put: async ({ providers }, ctx) => {
				await put(providers, ctx);
				return null;
			},
		}),
		{
			admit: (_params, principal) =>
				constant(principal.kind === "worker" ? allow({}) : deny("limits: a session's worker only")),
		},
	);
});
