// The Mistral Vibe reader against a fake vibe-acp: no real credential, network or model call.
import assert from "node:assert/strict";
import {
	chmodSync,
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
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
	const signIns = join(dir, "sign-ins");
	const env = {
		...process.env,
		// Where the reader looks for the provider's homes: never this machine's real ones.
		TMPDIR: dir,
		FAKE_ACP_SIGN_IN_LOG: signIns,
		VIBE_ACP_BIN: command,
		VIBE_HOME: source,
		FAKE_ACP_LOG: log,
		FAKE_ACP_AUTHENTICATED: String(authenticated),
	};
	return { env, log, dir, source, signIns };
}

/** A token file as Vibe writes it, whose sign-in ends `seconds` from now. */
function signIn(home: string, name: string, seconds: number): string {
	mkdirSync(home, { recursive: true });
	const bundle = { access_token: name, refresh_token: "r", id_token_expires_at: Date.now() / 1000 + seconds };
	const text = JSON.stringify({ version: 1, entries: { "cli-oidc:v1:tokens": JSON.stringify(bundle) } });
	writeFileSync(join(home, "oidc_tokens.json"), text);
	writeFileSync(join(home, "auth_mechanism.json"), JSON.stringify({ version: 1, mechanism: "oidc" }));
	return text;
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

it("gives vibe-acp a sign-in it can't renew, and leaves the user's as it was", async (t) => {
	const { env, source, signIns } = fake(t, true);
	const before = signIn(source, "mine", 600);
	assert.equal((await readLimits(provider, request, env)).problem, null);
	assert.equal(readFileSync(signIns, "utf8"), "file mine:no-refresh\n");
	assert.equal(readFileSync(join(source, "oidc_tokens.json"), "utf8"), before);
});

it("takes the provider's sign-in when it lasts longer than the one in Vibe's home", async (t) => {
	const { env, dir, source, signIns } = fake(t, true);
	const mine = signIn(source, "stale", -60);
	const theirs = signIn(join(dir, "mistral-vibe-home-1-a"), "providers", 600);
	assert.equal((await readLimits(provider, request, env)).problem, null);
	assert.equal(readFileSync(signIns, "utf8"), "file providers:no-refresh\n");
	assert.equal(readFileSync(join(source, "oidc_tokens.json"), "utf8"), mine);
	assert.equal(readFileSync(join(dir, "mistral-vibe-home-1-a", "oidc_tokens.json"), "utf8"), theirs);
});

it("doesn't run vibe-acp with a sign-in that is ending, or with one it can't see", async (t) => {
	const { env, log, source } = fake(t, true);
	signIn(source, "ending", 30);
	assert.equal((await readLimits(provider, request, env)).problem, "unreachable");
	// Signed in by browser with no token file: it is in the OS keyring.
	rmSync(join(source, "oidc_tokens.json"));
	assert.equal((await readLimits(provider, request, env)).problem, "unsupported");
	assert.equal(existsSync(log), false);
});
