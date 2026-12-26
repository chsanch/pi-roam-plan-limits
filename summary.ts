// What the figure says of the limits at a moment.
import type { LimitWindow, ProviderLimits } from "./contract.ts";

/** A window's use at `now`: nothing once it started again since it was read. */
export function percentAt(window: LimitWindow, now: number): number {
	return window.resetsAt !== null && window.resetsAt <= now ? 0 : window.percent;
}

/** From this percent used a window is a warning, and a fuller longer window may take the figure's place. */
const WARNING = 75;

/** Windows from the shortest to the longest: the order the figure prefers them in. */
const SHORTEST_FIRST: readonly LimitWindow["span"][] = ["5h", "week", "month", "api-month"];

/**
 * The window the figure shows of `row` at `now`: the provider's shortest window, or the fullest one instead when it is
 * at `WARNING`% or more and fuller than that, so a nearly used up week isn't hidden behind a calm 5 hours; `undefined`
 * when there is no row or no window.
 */
export function shownWindow(
	row: ProviderLimits | undefined,
	now: number,
): { name: string; span: LimitWindow["span"]; percent: number } | undefined {
	if (row === undefined) return undefined;
	const windows = row.windows.map((window) => ({ span: window.span, percent: percentAt(window, now) }));
	if (windows.length === 0) return undefined;
	let shortest = windows[0]!;
	for (const window of windows) {
		if (SHORTEST_FIRST.indexOf(window.span) < SHORTEST_FIRST.indexOf(shortest.span)) shortest = window;
	}
	let fullest = shortest;
	for (const window of windows) {
		if (window.percent > fullest.percent) fullest = window;
	}
	const chosen = fullest.percent >= WARNING && fullest.percent > shortest.percent ? fullest : shortest;
	return { name: row.name, span: chosen.span, percent: chosen.percent };
}

/** `rows` with `provider`'s row first, the others after it as they are; a new list, none changed. */
export function selectedFirst(
	rows: readonly ProviderLimits[],
	provider: string | undefined,
): readonly ProviderLimits[] {
	if (provider === undefined) return [...rows];
	const first = rows.find((row) => String(row.provider) === provider);
	if (first === undefined) return [...rows];
	return [first, ...rows.filter((row) => row !== first)];
}

/** How a use is coloured: a warning from `WARNING`%, negative from 90%. */
export function levelOf(percent: number): "neutral" | "warning" | "negative" {
	return percent >= 90 ? "negative" : percent >= WARNING ? "warning" : "neutral";
}
