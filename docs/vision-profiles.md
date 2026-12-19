# Operating the household profiles

Read [recovery](openclaw-recovery.md) and [the approved design](superpowers/specs/2026-12-20-vision-profiles-design.md) before activation. These files stage a private installation; no installer activates it. Use a fresh consistent backup and retain the whole previous runtime, plugin, helpers, private config and manually rendered guidance together.

## Account isolation

On CLIProxyAPI 8.1.23 reserve a distinct, non-reused client alias per account generation and upstream model. On the exact Team credential append `{"name":"gpt-6.3-astra","alias":"pantheon-team-astra","fork":true}` to `model_aliases`, preserving all prior entries. Do not configure this as a global OAuth alias. Verify the per-account model lists, existing aliases, upstream ID, tool calls, two pixel-only codes, `reasoning.effort` and selected account independently. Exercise an unavailable Team and a healthy second account with the same model in isolation. If another credential serves the alias, stop. The disconnected `tests/proxy-route.mjs` fixture uses local Codex API-key upstreams; it cannot establish OAuth identity on the installed proxy. Never copy a production OAuth directory into tests.

Call `deploy.team_route.prepare(config, inventory, team_id, owner)` on private inputs, not committed files. Each verified inventory row includes `connectionId`, `generation`, `provider` (the configured Responses provider), `plan` (`GPT Team` initially), `model` and `route`. Use distinct opaque IDs, not usernames or filenames. Validate the returned config via the pinned `openclaw config validate` in an isolated home. Confirm the effective owner and exact Zeus DM on ingress, the built-in runtime for all three agents, and no new grants to other senders. Use a private snapshot (0600 in a protected 0700 directory) at `PANTHEON_PROFILE_FILE`.

On rollback fence new requests first, restore compatible runtime and settings together, and undo only the reviewed alias addition if still identical and unused. Keep current receipts and account decisions; do not restore obsolete authorization or replay interrupted actions.

## Private state and provider contract

`PANTHEON_PROFILE_FILE` selects the opt-in v1 snapshot. Use a dedicated directory outside the workspaces. The adjacent `connections.json` is a private, credential-free array published atomically by the operator's provider integration. For example:

```json
[{"id":"team","generation":"first","name":"GPT Team","models":[{"model":"gpt-6.3-astra","route":"pantheon-team-astra","provider":"cliproxy-gpt","images":true,"tools":true,"efforts":["medium","high"]}]}]
```

Include GPT Personal and Kimi Pro as distinct rows, even if `models` is empty. Use stable non-secret IDs, unique per-generation aliases and a fresh generation for every reauthorization. Never reuse an ID for a different account. Only publish tested capabilities. `quotaName` can identify a different unique label in the operator's `~/bin/ai-limits` Tomsk report. Missing or ambiguous readings must be shown as unavailable. Discovery only reads the local inventory. It sends no notifications. A purchase alone does not provision a connection.

Stage `bin/install-pantheon-helpers dialogue-plugin ABS_PACKAGE_DIR` and configure the existing [owner dialogue](dialogue.md#telegram-shortcuts). Keep the snapshot and account decisions on persistent storage, mode 0600. A leftover `.lock` means operations are fenced; reconcile the state and any in-flight operation with the gateway stopped before clearing a stale lock. Retain the current snapshot through upgrades, invalidate `pending` on rollback. `photos-*.json` contains sensitive references and captions for up to 64 source groups, never new image bytes. Expiring the original media makes it unavailable. Exclude these indexes from logs and remove them when discarding a conversation.

The provider boundary is an operator-controlled `~/bin/pantheon-connection` executable, **not an agent tool**. It accepts exactly `verify` plus one JSON profile, or `remove` plus `{connectionId,generation}`. Only success may print `ok`. No shell, keys, provider filenames, paths or model output enter these arguments. The helper must check the authoritative inventory, live route, capability attestation and effective configuration on verify. For removal it must atomically compare the exact authorization generation and current non-use with deletion at the authority, and refresh inventory before acknowledging. Do not grant the gateway unrestricted management credentials. CLIProxyAPI delete-by-name alone is insufficient. Without this boundary switches and removals cannot succeed. Never retry an uncertain removal. Inspect the authoritative inventory read-only. Keep destructive operations disabled until the integration passes the concurrency rehearsal.

## Owner flow

Use «Подписки», «Модели», «Лимиты», «Какие модели доступны в GPT Team?», «Зевс, поставь себе medium», «Переведи всех на GPT Team» or «Пусть Сенека работает через OpenCode Go». Use «Скрой Kimi из лимитов» for display only, «Верни Kimi» to resume tracking, «Игнорируй OpenCode Go» to dismiss discovery. «Я больше не пользуюсь Kimi» stops selection after checking usage. The separate message offers single-use buttons for five minutes. Typed or transcribed confirmation does not remove a connection. Confirm each connection separately. Do not enable when another plugin can intercept management or when owner identity or original-update provenance is missing.

## Offline evidence vs activation

Run `bin/check-fixtures`, `node --test tests/{agent-profiles,image-context}.mjs` and both `tests/check-native-image-input` modes using `--patched --image` with a pristine local image. Run `tests/household-flow.mjs` and `tests/dialogue-runtime.mjs` with `PANTHEON_FIXTURE_PACKAGE` pointing at a disposable patched package in a disconnected namespace. `tests/proxy-route.mjs` requires `PANTHEON_FIXTURE_PROXY` pointing at the pinned binary there. The transport fixture uses a stub Telegram registration and a loopback Responses server. These checks cover separate boundaries; they do not prove a live Telegram round trip, optical recognition or a calendar write. Follow the [activation gates](superpowers/plans/2026-12-20-team-vision.md#operator-gate-for-each-stage) before any production change.
