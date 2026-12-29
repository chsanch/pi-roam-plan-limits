# Plan limits

A [Pi Roam](https://pi.dev) plugin that shows how much of each model provider's plan limits is used, below the
message field.

This is an unofficial community plugin, not made by Earendil or the model providers.

<img src="docs/plan-limits.gif" alt="In the Pi Roam conversation, the figure below the message field reads 5 h · 19% for the selected OpenCode Go model. Pressing it opens the Plan limits popover, which lists OpenCode Go (5 hours 19%, Week 33%, Month 4%), Anthropic (5 hours 16%, Week 12%), Mistral (API month 97% in negative red, 24.97 of 25.50 EUR, resets in 22 d) and OpenAI Codex (5 hours 0%, Week 3%), each window with its usage bar and reset time, with Read 2 min ago and Refresh below.">

## What it shows

- The figure below the message field names the limit it shows, for the provider of the selected model. That is its
  shortest one (5 hours, then week, then month), unless another is at 75% or more and fuller: then it shows the
  fullest, so a nearly used up week isn't hidden behind a calm 5 hours. Without data it shows "–".
- Pressing it lists all providers, the selected one first.
- Colours change from 75% and from 90% used.
- Only the Pi's owner sees it.
- The interface is in English and Spanish.

## Supported providers

| Provider | Windows | Source | Documented |
| --- | --- | --- | --- |
| OpenCode Go | 5 h, week, month | `GET https://opencode.ai/inference/go/v1/usage` | Yes |
| Mistral | API month (the API's allowance) | `GET https://api.mistral.ai/v1/billing/budget` | Yes (beta) |
| Mistral Vibe (fast ACP) | Week, month (Vibe's allowance) | Local `vibe-acp` `_account/read`, as pi-mistral-vibe | No |
| OpenAI Codex | 5 h, week (longer as month) | `GET https://chatgpt.com/backend-api/wham/usage`, as Codex | No |
| Anthropic | 5 h, week (subscription) | `GET https://api.anthropic.com/api/oauth/usage`, as Claude Code | No |

Anthropic and OpenAI Codex need a plan sign-in (OAuth), not an API key. They use undocumented endpoints that may
change or stop working; when they do, the plugin shows a problem, not a guessed number. Mistral's paid plans have
separate allowances for the API and for Vibe: `mistral` shows the API month, while `mistral-vibe` (Mistral Vibe fast
ACP) shows Vibe's month and, when Billing reports it, week. The Vibe reader starts a short-lived local `vibe-acp`,
selects a Mistral model in a disposable session without sending a prompt, calls `_account/read` and closes it. Vibe
must be signed in; otherwise the plugin shows a sign-in problem.

The reader never renews Vibe's sign-in, which lasts about 15 minutes: Vibe changes the refresh token at each renewal,
and a renewal made by a reader would sign out the other copies. It uses the newest sign-in it finds, in Vibe's home or
in the temporary homes of a running [pi-mistral-vibe](https://github.com/Mohammed-Ashour/pi-mistral-vibe) provider.
With none still valid it shows "Couldn't read it now" and keeps the last figures with their age. Using Vibe brings a
valid one. A browser sign-in kept in the OS keyring isn't read.

## Requirements

- Pi Roam `^1.12.0`
- Node.js `>=26.15.1`, as in `package.json` `engines`
- For Mistral Vibe (fast ACP): Vibe signed in and `vibe-acp` on `PATH` or in `~/.local/bin` (or `VIBE_ACP_BIN`)

## Install

```sh
pi-roam plugin install git:github.com/chsanch/pi-roam-plan-limits
```

Or use Add plugin on the Plugins page with the same source.

A Pi Roam plugin's server code runs with access to the Pi's data, so read the code before installing.

## Privacy and credentials

- For HTTP providers, the session's worker gets each credential through Pi Roam's own authorization, the one a model
  request gets, and sends it only to that provider's fixed address.
- For Mistral Vibe (fast ACP) the reader copies the newest sign-in, without its refresh token, into a private temporary
  Vibe home for a short-lived local `vibe-acp`. That includes reading the token file of a running pi-mistral-vibe
  provider. It never writes to those, disables telemetry and session logging, sends no prompt and removes the copy. No
  Vibe credential goes to the server.
- It hands the server percentages, reset times and, for Mistral's API, the budget amounts and currency. The server never
  receives a key.
- The server keeps the last reading in memory only.
- No telemetry. No model is called, so no tokens are spent.

## When it reads

- At most every 3 minutes while the page is visible, or on Refresh.
- Never twice within 20 seconds.
- A provider that doesn't answer keeps its last reading with its age.
- A provider deleted from Pi goes at the next reading.

## Development

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```

Browser tests run only when asked, with `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN` naming a Chromium binary.

To add a provider, add an entry to `SOURCES` in `providers.ts` and a test for it.

## License

MIT. See `LICENSE`. Third-party ACP notices are in `THIRD_PARTY_NOTICES.md`.
