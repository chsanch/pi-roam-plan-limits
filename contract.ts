// What the plugin's facets share. `Limits` (server) shows the last known use of each model provider's plan to the Pi's
// owner only; `LimitsIntake` (server) takes it from sessions' workers; `LimitsReader` (worker) asks the providers.
// No credential and no account detail is ever part of these.
import {
	arr,
	EpochMs,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	ThingId,
	union,
} from "@earendil-works/pi-roam/v1";
import { limitsPlugin } from "./plugin.ts";

/** One limit's window: how much of it is used (0 to 100), when it starts again, and the amounts where it has any.
 * `api-month` is a month of the API's own allowance. */
export const LimitWindow = obj({
	span: oneOf("5h", "week", "month", "api-month"),
	percent: int({ min: 0, max: 100 }),
	resetsAt: union([EpochMs, nul()]),
	amount: opt(obj({ used: str({ max: 40 }), of: str({ max: 40 }), currency: str({ max: 3 }) })),
});
export type LimitWindow = Static<typeof LimitWindow>;

/** Why a provider's limits couldn't be read: it has none to read, its sign-in was refused, or it didn't answer well. */
export const Problem = oneOf("unsupported", "refused", "unreachable");
export type Problem = Static<typeof Problem>;

/** A provider's limits as last read (`readAt`: when its windows were), and what went wrong at the last try. */
export const ProviderLimits = obj({
	provider: ThingId,
	name: str({ max: 200 }),
	windows: arr(LimitWindow),
	readAt: EpochMs,
	triedAt: EpochMs,
	problem: union([Problem, nul()]),
});
export type ProviderLimits = Static<typeof ProviderLimits>;

/** The Pi's providers' limits, for its owner only. */
export const Limits = limitsPlugin.remote("limits", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { providers: arr(ProviderLimits) },
});

/** Where a session's worker hands over what it read. Workers only; it answers nothing about the others. */
export const LimitsIntake = limitsPlugin.remote("intake", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { put: method(obj({ providers: arr(ProviderLimits) })) },
});

/** Reads the limits of the providers a session's agents use, on its worker. The answer goes to `Limits` alone. */
export const LimitsReader = limitsPlugin.remote("reader", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { refresh: method() },
	ticks: { read: { gives: ["refresh"] } },
});
