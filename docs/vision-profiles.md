# Operating the household profiles

Read [recovery](openclaw-recovery.md) and [the approved design](superpowers/specs/2026-12-20-vision-profiles-design.md) before activation. These files stage a private installation; no installer activates it. Use a fresh consistent backup and retain the whole previous runtime, plugin, helpers, private config and manually rendered guidance together.

## Account isolation

On CLIProxyAPI 8.1.23 reserve a distinct, non-reused client alias per account generation and upstream model. On the exact Team credential append `{"name":"gpt-6.3-astra","alias":"pantheon-team-astra","fork":true}` to `model_aliases`, preserving all prior entries. Do not configure this as a global OAuth alias. Verify the per-account model lists, existing aliases, upstream ID, tool calls, two pixel-only codes, `reasoning.effort` and selected account independently. Exercise an unavailable Team and a healthy second account with the same model in isolation. If another credential serves the alias, stop. The disconnected `tests/proxy-route.mjs` fixture uses local Codex API-key upstreams; it cannot establish OAuth identity on the installed proxy. Never copy a production OAuth directory into tests.

Call `deploy.team_route.prepare(config, inventory, team_id, owner)` on private inputs, not committed files. Each verified inventory row includes `connectionId`, `generation`, `provider` (the configured Responses provider), `plan` (`GPT Team` initially), `model` and `route`. Use distinct opaque IDs, not usernames or filenames. Validate the returned config via the pinned `openclaw config validate` in an isolated home. Confirm the effective owner and exact Zeus DM on ingress, the built-in runtime for all three agents, and no new grants to other senders. Use a private snapshot (0600 in a protected 0700 directory) at `PANTHEON_PROFILE_FILE`.

On rollback fence new requests first, restore compatible runtime and settings together, and undo only the reviewed alias addition if still identical and unused. Keep current receipts and account decisions; do not restore obsolete authorization or replay interrupted actions.
