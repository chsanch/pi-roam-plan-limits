// Mistral Vibe (fast ACP) has no API key for Pi Roam to call: its authorize answers "external-process". This reader
// asks the local vibe-acp instead, so Vibe's own sign-in never enters this plugin. The minimal ACP handshake and
// private-home isolation follow pi-mistral-vibe (MIT); see THIRD_PARTY_NOTICES.md.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import {
	accessSync,
	chmodSync,
	constants,
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { ReadProblem } from "./problem.ts";

const COPIED = ["config.toml", "oidc_tokens.json", "oidc_tokens.sealed.json", "mcp_oauth_tokens.json"] as const;
const TOKENS = new Set<string>(["oidc_tokens.json", "oidc_tokens.sealed.json", "mcp_oauth_tokens.json"]);
const LINKED = [
	".env",
	"auth_mechanism.json",
	"trusted_folders.toml",
	"model_catalog_cache.json",
	"whoami_cache.json",
	"managed_config_cache.json",
] as const;
const TEMP_PREFIX = "pi-roam-plan-limits-vibe-";
const DAY_MS = 24 * 60 * 60 * 1000;

type Choice = { readonly value: string; readonly name?: string; readonly description?: string };
type ConfigOption = { readonly id?: string; readonly currentValue?: unknown; readonly options?: readonly Choice[] };
type NewSession = { readonly sessionId?: string; readonly configOptions?: readonly ConfigOption[] };
type Pending = {
	readonly method: string;
	readonly resolve: (value: unknown) => void;
	readonly reject: (error: Error) => void;
	readonly cleanup: () => void;
};

/** The account Vibe reads with its own credentials. Nothing here returns a credential or an account detail beyond it. */
export async function readVibeAccount(signal: AbortSignal, env: NodeJS.ProcessEnv = process.env): Promise<unknown> {
	sweepTemp();
	const command = findVibeAcp(env);
	if (command === undefined) throw new ReadProblem("unsupported");
	const staged = stageHome(env);
	const connection = new AcpConnection(command, staged.cwd, childEnv(env, staged.home));
	let sessionId: string | undefined;
	try {
		await connection.request(
			"initialize",
			{
				protocolVersion: 1,
				clientCapabilities: {},
				clientInfo: { name: "pi-roam-plan-limits", title: "Plan limits", version: "0.2.1" },
			},
			signal,
		);
		const status = (await connection.request("_auth/status", {}, signal)) as { authenticated?: unknown };
		if (status.authenticated !== true) throw new ReadProblem("refused");
		const session = (await connection.request(
			"session/new",
			{ cwd: staged.cwd, mcpServers: [] },
			signal,
		)) as NewSession;
		if (typeof session.sessionId !== "string") throw new Error("vibe-acp gave no session");
		sessionId = session.sessionId;
		await selectMistralModel(connection, session, sessionId, signal);
		// ACP extension methods take a leading underscore on the wire; Vibe answers the AccountView itself.
		return await connection.request("_account/read", { sessionId }, signal);
	} finally {
		if (sessionId !== undefined) {
			await connection.request("session/close", { sessionId }, AbortSignal.timeout(2_000)).catch(() => undefined);
		}
		try {
			await connection.close();
		} finally {
			staged.dispose();
		}
	}
}

/** Vibe only includes the budget when its active model belongs to Mistral. This changes only the disposable session. */
async function selectMistralModel(
	connection: AcpConnection,
	session: NewSession,
	sessionId: string,
	signal: AbortSignal,
): Promise<void> {
	const option = session.configOptions?.find((each) => each.id === "model");
	const choices = option?.options ?? [];
	if (choices.length === 0) return;
	const current = choices.find((each) => each.value === option?.currentValue);
	const selected = current !== undefined && isMistral(current) ? current : choices.find(isMistral);
	if (selected === undefined) throw new ReadProblem("unsupported");
	if (selected.value === option?.currentValue) return;
	await connection.request(
		"session/set_config_option",
		{ sessionId, configId: "model", value: selected.value, type: "id" },
		signal,
	);
}

function isMistral(choice: Choice): boolean {
	const name = [choice.value, choice.name, choice.description].filter((each) => each !== undefined).join(" ");
	return /(?:^|[^a-z])(?:mistral|magistral|ministral)(?:[-_\s]|$)/i.test(name);
}

/** newline-delimited JSON-RPC over the child's stdio; no SDK and no model prompt. */
class AcpConnection {
	private readonly child: ChildProcess;
	private readonly exited: Promise<void>;
	private readonly pending = new Map<number, Pending>();
	private nextId = 1;
	private buffer = "";
	private done = false;

	constructor(command: string, cwd: string, env: NodeJS.ProcessEnv) {
		this.child = spawn(command, [], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
		this.child.stdout?.setEncoding("utf8");
		this.child.stdout?.on("data", (chunk: string) => this.onData(chunk));
		this.child.stderr?.resume();
		this.exited = new Promise((resolveExit) => {
			const finish = () => {
				this.fail(new Error("vibe-acp exited"));
				resolveExit();
			};
			this.child.once("error", finish);
			this.child.once("exit", finish);
			this.child.once("close", finish);
		});
	}

	request<T>(method: string, params: unknown, signal: AbortSignal): Promise<T> {
		if (this.done) return Promise.reject(new Error("vibe-acp exited"));
		const id = this.nextId++;
		return new Promise<T>((resolveRequest, reject) => {
			const cleanup = () => signal.removeEventListener("abort", onAbort);
			const onAbort = () => {
				this.pending.delete(id);
				cleanup();
				reject(signal.reason instanceof Error ? signal.reason : new Error("reading aborted"));
			};
			if (signal.aborted) {
				onAbort();
				return;
			}
			signal.addEventListener("abort", onAbort, { once: true });
			this.pending.set(id, {
				method,
				resolve: resolveRequest as (value: unknown) => void,
				reject,
				cleanup,
			});
			try {
				this.write({ jsonrpc: "2.0", id, method, params });
			} catch {
				this.pending.delete(id);
				cleanup();
				reject(new Error(`${method} could not be sent`));
			}
		});
	}

	async close(): Promise<void> {
		if (this.done) return this.exited;
		try {
			this.child.stdin?.end();
		} catch {
			// The exit handler rejects anything still pending.
		}
		this.child.kill("SIGTERM");
		const timer = setTimeout(() => {
			if (!this.done) this.child.kill("SIGKILL");
		}, 1_500);
		timer.unref();
		await this.exited;
		clearTimeout(timer);
	}

	private write(message: unknown): void {
		this.child.stdin?.write(`${JSON.stringify(message)}\n`);
	}

	private onData(chunk: string): void {
		this.buffer += chunk;
		let newline = this.buffer.indexOf("\n");
		while (newline >= 0) {
			const line = this.buffer.slice(0, newline).trim();
			this.buffer = this.buffer.slice(newline + 1);
			if (line !== "") {
				try {
					this.dispatch(JSON.parse(line) as Record<string, unknown>);
				} catch {
					// A non-JSON line is not an answer; the request still times out or the child exits.
				}
			}
			newline = this.buffer.indexOf("\n");
		}
	}

	private dispatch(message: Record<string, unknown>): void {
		if (typeof message.method === "string" && message.id !== undefined) {
			// No prompt is sent, so no permission or elicitation is expected. Refuse rather than hang if one appears.
			this.write({
				jsonrpc: "2.0",
				id: message.id,
				error: { code: -32601, message: "method not found" },
			});
			return;
		}
		if (typeof message.method === "string" || typeof message.id !== "number") return;
		const pending = this.pending.get(message.id);
		if (pending === undefined) return;
		this.pending.delete(message.id);
		pending.cleanup();
		if (message.error !== undefined) {
			pending.reject(new Error(`${pending.method} failed`));
		} else {
			pending.resolve(message.result);
		}
	}

	private fail(error: Error): void {
		if (this.done) return;
		this.done = true;
		for (const pending of this.pending.values()) {
			pending.cleanup();
			pending.reject(error);
		}
		this.pending.clear();
	}
}

/** VIBE_ACP_BIN, then PATH, then ~/.local/bin/vibe-acp. */
function findVibeAcp(env: NodeJS.ProcessEnv): string | undefined {
	const override = env.VIBE_ACP_BIN?.trim();
	if (override !== undefined && override !== "") {
		if (override.includes("/")) return executable(override) ? override : undefined;
		for (const dir of (env.PATH ?? "").split(delimiter)) {
			const candidate = join(dir, override);
			if (dir !== "" && executable(candidate)) return candidate;
		}
		return undefined;
	}
	for (const dir of (env.PATH ?? "").split(delimiter)) {
		const candidate = join(dir, "vibe-acp");
		if (dir !== "" && executable(candidate)) return candidate;
	}
	const local = join(env.HOME?.trim() || homedir(), ".local", "bin", "vibe-acp");
	return executable(local) ? local : undefined;
}

function executable(path: string): boolean {
	try {
		accessSync(path, constants.X_OK);
		return statSync(path).isFile();
	} catch {
		return false;
	}
}

function resolveVibeHome(env: NodeJS.ProcessEnv): string {
	const home = env.HOME?.trim() || homedir();
	const configured = env.VIBE_HOME?.trim();
	if (configured === undefined || configured === "") return join(home, ".vibe");
	return resolve(
		configured === "~" ? home : configured.startsWith("~/") ? join(home, configured.slice(2)) : configured,
	);
}

type StagedHome = { readonly home: string; readonly cwd: string; readonly dispose: () => void };

/** A private home and cwd: Vibe can refresh its own tokens, but session/config writes stay in the temporary folder. */
function stageHome(env: NodeJS.ProcessEnv): StagedHome {
	const root = mkdtempSync(join(tmpdir(), `${TEMP_PREFIX + process.pid}-`));
	chmodSync(root, 0o700);
	const home = join(root, "home");
	const cwd = join(root, "cwd");
	mkdirSync(home, { mode: 0o700 });
	mkdirSync(cwd, { mode: 0o700 });
	const source = resolveVibeHome(env);
	const baselines = new Map<string, Buffer>();
	let disposed = false;
	const dispose = () => {
		if (disposed) return;
		disposed = true;
		for (const [name, baseline] of baselines) writeBackToken(home, source, name, baseline);
		removeTree(root);
	};
	try {
		if (existsSync(source)) {
			for (const name of COPIED) {
				const from = join(source, name);
				if (!isFile(from)) continue;
				copyFileSync(from, join(home, name));
				chmodSync(join(home, name), 0o600);
				if (TOKENS.has(name)) baselines.set(name, readFileSync(from));
			}
			for (const name of LINKED) {
				const from = join(source, name);
				if (existsSync(from)) symlinkSync(from, join(home, name));
			}
		}
		return { home, cwd, dispose };
	} catch (error) {
		dispose();
		throw error;
	}
}

function childEnv(env: NodeJS.ProcessEnv, home: string): NodeJS.ProcessEnv {
	const base = { ...env };
	for (const key of Object.keys(base)) if (key.toUpperCase() === "VIBE_HOME") delete base[key];
	return {
		...base,
		VIBE_HOME: home,
		VIBE_SESSION_LOGGING__ENABLED: "false",
		VIBE_SESSION_LOGGING__GENERATE_TITLES: "false",
		VIBE_ENABLE_UPDATE_CHECKS: "false",
		VIBE_ENABLE_AUTO_UPDATE: "false",
		VIBE_ENABLE_TELEMETRY: "false",
		VIBE_INCLUDE_PROJECT_CONTEXT: "false",
		VIBE_ENABLE_SUBAGENTS: "false",
		VIBE_ENABLE_BACKGROUND_PROCESSES: "false",
		VIBE_ENABLE_CONNECTORS: "false",
		VIBE_ENABLE_MCP: "false",
		VIBE_DEFAULT_APPROVAL_POLICY: "ask",
		VIBE_ENABLE_AUTO_APPROVE: "false",
		VIBE_BYPASS_TOOL_PERMISSIONS: "false",
	};
}

function isFile(path: string): boolean {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
}

/** A refreshed token goes back only if its source has not changed meanwhile. */
function writeBackToken(staged: string, source: string, name: string, baseline: Buffer): void {
	try {
		const updated = readFileSync(join(staged, name));
		if (updated.equals(baseline)) return;
		const target = join(source, name);
		if (!isFile(target) || !readFileSync(target).equals(baseline)) return;
		const temporary = join(source, `.${name}.${process.pid}.plan-limits.tmp`);
		writeFileSync(temporary, updated, { mode: 0o600 });
		renameSync(temporary, target);
		chmodSync(target, 0o600);
	} catch {
		// Cleanup is best effort; a later sign-in still works from the source home.
	}
}

/** Remove a crashed reader's temporary credentials, but never another live reader's. */
function sweepTemp(): void {
	let names: string[];
	try {
		names = readdirSync(tmpdir());
	} catch {
		return;
	}
	for (const name of names) {
		const match = new RegExp(`^${TEMP_PREFIX}(\\d+)-`).exec(name);
		if (match === null) continue;
		const path = join(tmpdir(), name);
		try {
			const pid = Number(match[1]);
			const old = Date.now() - statSync(path).mtimeMs > DAY_MS;
			if (old || (pid !== process.pid && !alive(pid))) removeTree(path);
		} catch {
			// It may have been removed by its owner meanwhile.
		}
	}
}

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

function removeTree(path: string): void {
	try {
		rmSync(path, { recursive: true, force: true });
	} catch {
		try {
			execFileSync("chmod", ["-R", "u+w", path], { stdio: "ignore" });
		} catch {
			// Not available on every platform.
		}
		try {
			rmSync(path, { recursive: true, force: true });
		} catch {
			// Best effort only.
		}
	}
}
