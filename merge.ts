// How a new reading joins what is known.
import type { ProviderLimits } from "./contract.ts";

/** A provider nobody tried for a day is no longer used: it is left out. */
const FORGET_MS = 24 * 60 * 60 * 1000;

/**
 * `known` with `read` over it, by name, leaving out `removed`. A provider that didn't answer this time keeps its last
 * windows and their time, with the problem beside them; one that says it has none to read, or refuses the sign-in,
 * keeps no old number.
 */
export function merged(
	known: readonly ProviderLimits[],
	read: readonly ProviderLimits[],
	now: number,
	removed: ReadonlySet<string>,
): readonly ProviderLimits[] {
	const rows = new Map(known.filter((row) => !removed.has(row.provider)).map((row) => [row.provider, row]));
	for (const row of read) {
		if (removed.has(row.provider)) continue;
		const before = rows.get(row.provider);
		rows.set(
			row.provider,
			row.problem === "unreachable" && before !== undefined
				? { ...row, windows: before.windows, readAt: before.readAt }
				: row,
		);
	}
	return [...rows.values()]
		.filter((row) => now - row.triedAt < FORGET_MS)
		.sort((a, b) => a.name.localeCompare(b.name) || a.provider.localeCompare(b.provider));
}
