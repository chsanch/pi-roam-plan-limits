// The Mistral Vibe reader against a fake vibe-acp: no real credential, network or model call.
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { ThingId } from "@earendil-works/pi-roam/v1";
import type { Provider } from "../read.ts";
import { readLimits } from "../read.ts";

const FAKE = fileURLToPath(new URL("./fixtures/fake-vibe-acp.cjs", import.meta.url));
const RESET = Date.parse("2027-01-18T00:00:00Z");
const WEEK_RESET = Date.parse("2027-01-11T00:00:00Z");

const provider: Provider = {
	thing: "p1" as ThingId,
	name: "Mistral Vibe (fast ACP)",
	type: "mistral-vibe",
	method: "api_key",
	key: async () => {
		throw new Error("the external-process placeholder must not be read");
	},
};
const request: typeof fetch = async () => {
	throw new Error("Vibe must not use HTTP");
};

function fake(t: TestContext, authenticated: boolean) {
	const dir = mkdtempSync(join(tmpdir(), "plan-limits-vibe-test-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const command = join(dir, "vibe-acp");
	copyFileSync(FAKE, command);
	chmodSync(command, 0o755);
	const source = join(dir, "source");
	mkdirSync(source);
	const log = join(dir, "methods");
	const env = {
		...process.env,
		VIBE_ACP_BIN: command,
		VIBE_HOME: source,
		FAKE_ACP_LOG: log,
		FAKE_ACP_AUTHENTICATED: String(authenticated),
	};
	return { env, log };
}

function methods(log: string): string[] {
	return readFileSync(log, "utf8").trim().split("\n");
}

it("reads Vibe's budget through ACP, selects Mistral and leaves no prompt or temporary home", async (t) => {
	const { env, log } = fake(t, true);
	const row = await readLimits(provider, request, env);
	assert.equal(row.problem, null);
	assert.deepEqual(row.windows, [
		{ span: "week", percent: 21, resetsAt: WEEK_RESET },
		{ span: "month", percent: 63, resetsAt: RESET },
	]);
	assert.deepEqual(methods(log), [
		"initialize",
		"_auth/status",
		"session/new",
		"session/set_config_option:mistral-5-0-flash",
		"_account/read",
		"session/close",
	]);
	const leftovers = readdirSync(tmpdir()).filter((name) =>
		name.startsWith(`pi-roam-plan-limits-vibe-${process.pid}-`),
	);
	assert.deepEqual(leftovers, []);
});

it("reports Vibe's signed-out state without creating a session", async (t) => {
	const { env, log } = fake(t, false);
	const row = await readLimits(provider, request, env);
	assert.equal(row.problem, "refused");
	assert.deepEqual(row.windows, []);
	assert.deepEqual(methods(log), ["initialize", "_auth/status"]);
});
