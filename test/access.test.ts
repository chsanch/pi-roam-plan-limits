// Who may see the limits: the Pi's owner; no other person, and a person can't hand any over.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type EpochMs, isChordError, type ThingId } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	owner,
	person,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { Limits, LimitsIntake, type ProviderLimits } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

it("shows the limits to the owner only", async () => {
	const server = await testServer({ plugins: [ROOT] }, context);
	try {
		const boss = await owner(server, context);
		const ann = await person(server, { name: "Ann" }, context);
		const forbidden = (error: unknown) => isChordError(error, "forbidden");
		await server.host.root(
			async (ctx) => assert.deepEqual((await ctx.get(Limits, {})).providers.value, []),
			context,
			{ principal: boss },
		);
		await assert.rejects(
			server.host.root(async (ctx) => void (await ctx.get(Limits, {})), context, { principal: ann }),
			forbidden,
		);
		await assert.rejects(
			server.host.root(async (ctx) => void (await ctx.get(LimitsIntake, {})), context, { principal: boss }),
			forbidden,
		);
	} finally {
		await server.close(context);
	}
});

it("drops a provider removed from Pi at the next reading, keeping the others", async () => {
	const server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	try {
		const boss = await owner(server, context);
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const first = await testModelProvider(server, { workspace: pi, by: boss, name: "One" }, context);
		const second = await testModelProvider(server, { workspace: pi, by: boss, name: "Two" }, context);
		const third = await testModelProvider(server, { workspace: pi, by: boss, name: "Three" }, context);
		const now = Date.now();
		const row = (name: string, id: string): ProviderLimits => ({
			provider: id as ThingId,
			name,
			windows: [{ span: "5h", percent: 10, resetsAt: null }],
			readAt: now as EpochMs,
			triedAt: now as EpochMs,
			problem: null,
		});
		const worker = { kind: "worker" as const, session: ids.session("limits-worker") };
		const put = (providers: readonly ProviderLimits[]) =>
			server.host.root(
				async (ctx) => (await ctx.get(LimitsIntake, {})).put({ providers: [...providers] }, ctx),
				context,
				{ principal: worker },
			);
		const seen = () =>
			server.host.root(
				async (ctx) => (await ctx.get(Limits, {})).providers.value.map((each) => each.name),
				context,
				{ principal: boss },
			);
		await put([row("One", first), row("Two", second)]);
		assert.deepEqual(await seen(), ["One", "Two"]);
		await put([row("Three", third)]);
		assert.deepEqual(await seen(), ["One", "Three", "Two"]);
		await (await thingsStore(server.host, context)).remove({ workspace: pi, thing: first }, context);
		await put([row("Two", second)]);
		assert.deepEqual(await seen(), ["Three", "Two"]);
		await put([row("One", first)]);
		assert.deepEqual(await seen(), ["Three", "Two"]);
	} finally {
		await server.close(context);
	}
});
