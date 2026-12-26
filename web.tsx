// The figure below the composer: which limit it shows and how much of it is used for the provider of the model
// selected in this conversation, its popover every provider's. For the Pi's owner only: nobody else is let in on
// `Limits`, and the figure draws nothing for them.
import { Button, Meter } from "@earendil-works/elanor-react";
import { defineFacet, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { Popover, useAction, useHeld, useMessages, usePopup } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useState } from "react";
import { Limits, LimitsReader, type LimitWindow, type ProviderLimits } from "./contract.ts";
import { messages } from "./messages.ts";
import { limitsPlugin } from "./plugin.ts";
import { levelOf, percentAt, selectedFirst, shownWindow } from "./summary.ts";
import styles from "./web.module.css";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "footer", part: limitsPlugin.id("figure"), component: LimitsFigure });
	self.contribute(Translations, messages.translations);
});

const MINUTE = 60_000;

/** While a page shows the figure, the limits are read again once they are this old. */
const STALE_MS = 3 * MINUTE;

const READ = ["providers"] as const;
const CHOICE_READ = ["model"] as const;

/** The figure, inside a session (its worker does the reading). */
function LimitsFigure({ where }: ComposerButtonProps) {
	const hold = useHeld(Limits, {}, READ);
	const { session, conversation } = where;
	if (hold.kind !== "ready" || session === undefined || conversation === undefined) return null;
	return <Figure rows={hold.held.data.providers} session={session} conversation={conversation} />;
}

function Figure({
	rows,
	session,
	conversation,
}: {
	readonly rows: readonly ProviderLimits[];
	readonly session: SessionId;
	readonly conversation: ConversationKey;
}) {
	const choice = useHeld(ConversationChoice, { session, conversation }, CHOICE_READ);
	const { t } = useMessages(messages);
	const span = useSpan();
	const popup = usePopup();
	const now = useNow();
	const { refresh, pending } = useRefresh(session);
	const tried = rows.reduce((newest, row) => Math.max(newest, row.triedAt), 0);
	useEffect(() => {
		if (document.visibilityState === "visible" && now - tried > STALE_MS) refresh();
	}, [now, tried, refresh]);
	const model = choice.kind === "ready" ? choice.held.data.model : undefined;
	const provider = model === undefined || model === null ? undefined : String(model.provider);
	const top = shownWindow(
		provider === undefined ? undefined : rows.find((row) => String(row.provider) === provider),
		now,
	);
	const shown = selectedFirst(rows, provider);
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				aria-label={top === undefined ? t("figureEmpty") : t("figure", top.name, t("span", top.span), top.percent)}
				className={styles.figure}
				data-limits-figure={top?.percent ?? ""}
				data-limits-span={top?.span ?? ""}
			>
				<span aria-hidden className={styles.dot} data-level={top === undefined ? "none" : levelOf(top.percent)} />
				{top === undefined ? "–" : `${t("spanShort", top.span)} · ${t("percent", top.percent)}`}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="start" side="top" sideOffset={4}>
					<Popover.Popup data-limits-detail="">
						<div className={styles.detail}>
							<Popover.Title>{t("title")}</Popover.Title>
							{shown.map((row) => (
								<Provider key={row.provider} now={now} row={row} />
							))}
							<div className={styles.foot}>
								<span>{pending || tried === 0 ? t("reading") : t("readAgo", span(now - tried))}</span>
								<Button hierarchy="tertiary" onClick={refresh} pending={pending}>
									{t("refresh")}
								</Button>
							</div>
						</div>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

/** A provider: its name, a line per window, and what went wrong at the last try. */
function Provider({ row, now }: { readonly row: ProviderLimits; readonly now: number }) {
	const { t } = useMessages(messages);
	const span = useSpan();
	return (
		<section className={styles.provider} data-limits-provider={row.name}>
			<h3 className={styles.name}>{row.name}</h3>
			{row.windows.map((window) => (
				<Window key={window.span} now={now} window={window} />
			))}
			{row.problem === null ? null : (
				<p className={styles.note}>
					{t("problem", row.problem)}
					{row.windows.length === 0 ? "" : ` · ${t("readAgo", span(now - row.readAt))}`}
				</p>
			)}
		</section>
	);
}

/** A window: its name, its bar, how much is used; below them when it starts again. */
function Window({ window, now }: { readonly window: LimitWindow; readonly now: number }) {
	const { t } = useMessages(messages);
	const span = useSpan();
	const percent = percentAt(window, now);
	const level = levelOf(percent);
	const { amount, resetsAt } = window;
	const notes = [
		...(amount === undefined ? [] : [t("amount", amount.used, `${amount.of} ${amount.currency}`)]),
		...(resetsAt === null ? [] : [resetsAt <= now ? t("resetDone") : t("resets", span(resetsAt - now))]),
	];
	return (
		<div className={styles.window}>
			<span>{t("span", window.span)}</span>
			<Meter.Root aria-label={t("span", window.span)} className={styles.meter} semantic={level} value={percent}>
				<Meter.Track className={styles.track}>
					<Meter.Indicator className={level === "neutral" ? styles.neutral : undefined} />
				</Meter.Track>
			</Meter.Root>
			<span className={styles.percent}>{t("percent", percent)}</span>
			<span className={styles.when}>{notes.join(" · ")}</span>
		</div>
	);
}

/** A length of time in its two largest units (days alone from a week on), in the reader's language. */
function useSpan(): (ms: number) => string {
	const { t } = useMessages(messages);
	return (ms) => {
		const minutes = Math.max(0, Math.round(ms / MINUTE));
		if (minutes < 60) return t("minutes", minutes);
		const hours = Math.floor(minutes / 60);
		if (hours < 24) return t("hours", hours, minutes % 60);
		const days = Math.floor(hours / 24);
		return days < 7 ? t("days", days, hours % 24) : t("wholeDays", days);
	};
}

/** The time, told again every half minute and as the page comes back in front. */
function useNow(): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const tick = () => setNow(Date.now());
		const timer = setInterval(tick, MINUTE / 2);
		document.addEventListener("visibilitychange", tick);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", tick);
		};
	}, []);
	return now;
}

/** Asks the session's worker to read the limits; `refresh` changes only as the worker comes or goes. */
function useRefresh(session: SessionId) {
	const hold = useHeld(LimitsReader, { session }, []);
	const read = hold.kind === "ready" ? hold.held.can.read : undefined;
	const { run, pending } = useAction();
	const refresh = useCallback(() => {
		if (read !== undefined) void run((ctx) => read.refresh(ctx));
	}, [read, run]);
	return { refresh, pending };
}
