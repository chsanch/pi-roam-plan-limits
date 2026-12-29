## [0.2.1]

### Fixed

- Mistral Vibe reading: use ACP's `_account/read` wire method and accept its camelCase budget fields. Version 0.2.0
  returned "Couldn't read it now" even with a valid sign-in.

## [0.2.0]

### Added

- Mistral Vibe (fast ACP): Vibe's month and, when reported, week, read through a short-lived local `vibe-acp`. It is
  separate from Mistral's API month; no prompt or tokens are used, and Vibe's credential stays in its own process.

## [0.1.0]

### Added

- A figure below the message field, for the provider of the selected model, naming the limit it shows: its shortest
  one, or the fullest once that is at 75% or more used. "–" when there is no data.
- A popover, when the figure is pressed, listing every provider with its windows, percentages, reset times and, for
  Mistral, the budget amounts and currency; the selected provider comes first.
- Warning colour from 75% used and negative colour from 90%.
- Supported providers: OpenCode Go (5 h, week, month), Mistral (API month, not Vibe's), OpenAI Codex (5 h,
  week) and Anthropic (5 h, week). Anthropic and Codex need a plan sign-in, not an API key.
- Problems are shown as such, never as a guessed number: no data, sign-in refused, or no answer now.
- Visible to the Pi's owner only.
- Interface in English and Spanish.
- Reading on the session's worker through Pi Roam's own authorization; each credential is sent only to that
  provider's fixed address. No model is called and no tokens are spent.
- Last reading kept in memory on the server only; no telemetry.
- Reads at most every 3 minutes while the page is visible, or on Refresh, and never twice within 20 seconds.
- A provider that doesn't answer keeps its last reading with its age; a provider deleted from Pi disappears at the
  next reading.
