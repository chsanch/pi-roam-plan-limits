#!/usr/bin/env node
const fs = require("node:fs");

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
	buffer += chunk;
	let newline = buffer.indexOf("\n");
	while (newline >= 0) {
		const line = buffer.slice(0, newline);
		buffer = buffer.slice(newline + 1);
		newline = buffer.indexOf("\n");
		if (line.trim() === "") continue;
		const request = JSON.parse(line);
		const selected = request.method === "session/set_config_option" ? `:${request.params.value}` : "";
		fs.appendFileSync(process.env.FAKE_ACP_LOG, `${request.method}${selected}\n`);
		if (request.id === undefined) continue;
		let result;
		switch (request.method) {
			case "initialize":
				result = { protocolVersion: 1 };
				break;
			case "_auth/status":
				result = { authenticated: process.env.FAKE_ACP_AUTHENTICATED !== "false" };
				break;
			case "session/new":
				result = {
					sessionId: "session-1",
					configOptions: [
						{
							id: "model",
							currentValue: "deepseek-v4",
							options: [
								{ value: "deepseek-v4", name: "DeepSeek", description: "deepseek-v4" },
								{ value: "codestral-latest", name: "Codestral", description: "codestral-latest" },
								{
									value: "mistral-5-0-flash",
									name: "Mistral 5 Flash",
									description: "mistral-5-0-flash",
								},
							],
						},
					],
				};
				break;
			case "session/set_config_option":
				result = { configOptions: [] };
				break;
			case "account/read":
				result = {
					status: "ready",
					budget: {
						usage_percentage: 63.9,
						reset_at: "2027-01-18T00:00:00Z",
						payg_enabled: false,
						windows: [
							{
								name: "week",
								usage_percentage: 21.9,
								resets_at: "2027-01-11T00:00:00Z",
							},
						],
					},
				};
				break;
			case "session/close":
				result = {};
				break;
			default:
				process.stdout.write(
					`${JSON.stringify({
						jsonrpc: "2.0",
						id: request.id,
						error: { code: -32601, message: "unexpected method" },
					})}\n`,
				);
				continue;
		}
		process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: request.id, result })}\n`);
	}
});
