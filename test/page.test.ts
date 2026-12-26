// The figure in a session's composer, for the owner, and its popover: a full page, since the composer is the app's.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type EpochMs, sessionOf, type ThingId } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { openPage, owner, TEST_MODEL_PROVIDER, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { LimitsIntake, type LimitWindow, type ProviderLimits } from "../contract.ts";

// The plugin without its `node_modules`: a session's worker doesn't find the built-in contracts from a Pi Roam in there.
const PLUGIN = fileURLToPath(new URL("../", import.meta.url));
const TEMP = mkdtempSync(join(tmpdir(), "limits-"));
const ROOT = join(TEMP, "pi-roam-plan-limits");
cpSync(PLUGIN, ROOT, { recursive: true, filter: (path) => !/\/(node_modules|test|\.git)$/.test(path) });
after(() => rmSync(TEMP, { recursive: true, force: true }));
const SHOTS = process.env.LIMITS_SHOTS;
const HOUR = 3_600_000;

for (const [look, viewport, colorScheme] of [
	["desktop", { width: 1200, height: 800, phone: false }, "light"],
	["phone", { width: 390, height: 844, phone: true }, "dark"],
] as const) {
	it(`shows the selected provider's limit, and every provider's when pressed (${look})`, async () => {
		const page = await openPage(
			{ plugins: [ROOT, TEST_MODEL_PROVIDER], as: (server, ctx) => owner(server, ctx), viewport, colorScheme },
			context,
		);
		const { browser, server } = page;
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const zeta = await testModelProvider(server, { workspace: pi, by: page.as, name: "Zeta" }, context);
		const mistral = await testModelProvider(server, { workspace: pi, by: page.as, name: "Mistral" }, context);
		const other = await testModelProvider(server, { workspace: pi, by: page.as, name: "Other" }, context);
		const { chosen, none } = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const make = async (name: string, input: object) => {
				const { workspace } = await makeWorkspace(
					things,
					SessionWorkspace,
					{ workspace: pi, name, input, by: { kind: "person", person: page.as.person } },
					ctx,
				);
				return sessionOf(workspace);
			};
			return {
				chosen: await make("Chosen", { model: { provider: zeta, model: "faux-1", thinking: "off" } }),
				none: await make("None", {}),
			};
		}, context);
		const now = Date.now();
		const window = (span: LimitWindow["span"], percent: number, hours: number): LimitWindow => ({
			span,
			percent,
			resetsAt: (now + hours * HOUR) as EpochMs,
		});
		const row = (
			name: string,
			id: string,
			windows: LimitWindow[],
			problem: ProviderLimits["problem"] = null,
		): ProviderLimits => ({
			provider: id as ThingId,
			name,
			windows,
			readAt: now as EpochMs,
			triedAt: now as EpochMs,
			problem,
		});
		await server.host.root(
			async (ctx) =>
				(await ctx.get(LimitsIntake, {})).put(
					{
						providers: [
							row("Zeta", zeta, [window("5h", 19, 1.3), window("week", 40, 48)]),
							row("Mistral", mistral, [
								{ ...window("api-month", 97, 535), amount: { used: "24.80", of: "25.50", currency: "EUR" } },
							]),
							row("Other", other, [], "unsupported"),
						],
					},
					ctx,
				),
			context,
			{ principal: { kind: "worker", session: chosen } },
		);
		const outside = `(() => { const box = document.querySelector("[data-limits-detail]").getBoundingClientRect();
			return box.left < 0 || box.right > innerWidth || box.top < 0; })()`;
		// The figure: its text on one line, the whole button inside the page, and its dot's level.
		const figurePlace = () =>
			browser.evaluate<{ lines: number; inside: boolean; level: string }>(`(() => {
				const figure = document.querySelector("[data-limits-figure]");
				const box = figure.getBoundingClientRect();
				const range = document.createRange();
				range.selectNodeContents(figure.lastChild);
				return {
					lines: range.getClientRects().length,
					inside: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
					level: figure.querySelector("[data-level]").getAttribute("data-level"),
				};
			})()`);

		// Zeta (the selected model's provider) is at 19% in its 5 hours and 40% in its week; Mistral, another
		// provider, is higher at 97%. The figure names the 5 hours and shows their 19%, on one line, inside the page.
		await browser.open(`${page.origin}/at/w/${chosen}`);
		await browser.wait(`document.querySelector("[data-limits-figure='19']") !== null`);
		const figure = await browser.text("[data-limits-figure]");
		assert.ok(figure.includes("5 h"), `figure: ${figure}`);
		assert.ok(figure.includes("19%"), `figure: ${figure}`);
		assert.ok(!figure.includes("40%"), `figure: ${figure}`);
		assert.ok(!figure.includes("97%"), `figure: ${figure}`);
		assert.equal(
			await browser.evaluate<string | null>(
				`document.querySelector("[data-limits-figure]").getAttribute("data-limits-span")`,
			),
			"5h",
		);
		assert.equal(
			await browser.evaluate<string | null>(
				`document.querySelector("[data-limits-figure]").getAttribute("aria-label")`,
			),
			"Plan limits: Zeta, 5 hours, 19% used",
		);
		assert.deepEqual(await figurePlace(), { lines: 1, inside: true, level: "neutral" });
		await browser.click("[data-limits-figure]");
		await browser.settled("[data-limits-detail]");
		const text = await browser.text("[data-limits-detail]");
		if (SHOTS !== undefined) await browser.screenshot(`${SHOTS}/${look}.png`);
		for (const said of ["Zeta", "19%", "Mistral", "API month", "97%", "24.80 of 25.50 EUR", "No limit data"]) {
			assert.ok(text.includes(said), `${said} in: ${text}`);
		}
		const order = await browser.evaluate<string[]>(
			`[...document.querySelectorAll("[data-limits-provider]")].map((each) => each.getAttribute("data-limits-provider"))`,
		);
		assert.deepEqual(order, ["Zeta", "Mistral", "Other"]);
		assert.equal(await browser.evaluate(outside), false, "the popover fits the page");

		// No model chosen: the figure shows "–", though Mistral is at 97%.
		await browser.open(`${page.origin}/at/w/${none}`);
		await browser.wait(
			`document.querySelector("[data-limits-figure=''] [data-level='none']") !== null && ` +
				`document.body.textContent.includes("No model is chosen")`,
		);
		const empty = await browser.text("[data-limits-figure]");
		assert.ok(empty.includes("–"), `figure: ${empty}`);
		assert.ok(!empty.includes("97%"), `figure: ${empty}`);
		assert.deepEqual(await figurePlace(), { lines: 1, inside: true, level: "none" });
		await browser.click("[data-limits-figure]");
		await browser.settled("[data-limits-detail]");
		const all = await browser.text("[data-limits-detail]");
		if (SHOTS !== undefined) await browser.screenshot(`${SHOTS}/${look}-none.png`);
		for (const said of ["Zeta", "19%", "Mistral", "97%", "Other", "No limit data"]) {
			assert.ok(all.includes(said), `${said} in: ${all}`);
		}
		assert.equal(await browser.evaluate(outside), false, "the popover fits the page");
	});
}
