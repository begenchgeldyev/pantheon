# Operating the household profiles

Read [recovery](openclaw-recovery.md) and [the approved design](superpowers/specs/2026-12-20-vision-profiles-design.md) before activation. These files stage a private installation; no installer activates it. Use a fresh consistent backup and retain the whole previous runtime, plugin, helpers, private config and manually rendered guidance together.

## Account isolation

On CLIProxyAPI 8.1.23 reserve a distinct, non-reused client alias per account generation and upstream model. On the exact Team credential append `{"name":"gpt-6.3-astra","alias":"pantheon-team-astra","fork":true}` to `model_aliases`, preserving all prior entries. Do not configure this as a global OAuth alias. Verify the per-account model lists, existing aliases, upstream ID, tool calls, two pixel-only codes, `reasoning.effort` and selected account independently. Exercise an unavailable Team and a healthy second account with the same model in isolation. If another credential serves the alias, stop. The disconnected `tests/proxy-route.mjs` fixture uses local Codex API-key upstreams and two synthetic OAuth accounts with distinct failing CONNECT tunnels. This establishes which account was attempted in the fixture. Never copy a production OAuth directory into tests.

Call `deploy.team_route.prepare(config, inventory, team_id, owner)` on private inputs, not committed files. Each verified inventory row includes `connectionId`, `generation`, `provider` (the configured Responses provider), `plan` (`GPT Team` initially), `model` and `route`. Use distinct opaque IDs, not usernames or filenames. Validate the returned config via the pinned `openclaw config validate` in an isolated home. Confirm the effective owner and exact Zeus DM on ingress, the built-in runtime for all three agents, and no new grants to other senders. Use a private snapshot (0600 in a protected 0700 directory) at `PANTHEON_PROFILE_FILE`.

On rollback fence new requests first, restore compatible runtime and settings together, and undo only the reviewed alias addition if still identical and unused. Keep current receipts and account decisions; do not restore obsolete authorization or replay interrupted actions.

## Private state and provider contract

`PANTHEON_PROFILE_FILE` selects the opt-in v1 snapshot. Use a dedicated directory outside the workspaces. The adjacent `connections.json` is a private, credential-free array published atomically by the operator's provider integration. For example:

```json
[{"id":"team","generation":"0123456789abcdef0123456789abcdef","name":"GPT Team","models":[{"model":"gpt-6.3-astra","route":"pantheon-team-astra","provider":"cliproxy-gpt","images":true,"tools":true,"efforts":["medium","high"]}]}]
```

Include GPT Personal and Kimi Pro as distinct rows, even if `models` is empty. Use stable non-secret IDs, unique per-generation aliases and a fresh generation for every reauthorization. Never reuse an ID for a different account. Only publish tested capabilities. `quotaName` can identify a different unique label in the operator's `~/bin/ai-limits` Tomsk report. Missing or ambiguous readings must be shown as unavailable. Discovery only reads the local inventory. It sends no notifications. A purchase alone does not provision a connection.

Stage `bin/install-pantheon-helpers dialogue-plugin ABS_PACKAGE_DIR` and configure the existing [owner dialogue](dialogue.md#telegram-shortcuts). Keep the snapshot and account decisions on persistent storage, mode 0600. A leftover `.lock` means operations are fenced; reconcile the state and any in-flight operation with the gateway stopped before clearing a stale lock. Retain the current snapshot through upgrades, invalidate `pending` on rollback. `photos-*.json` contains sensitive references and captions for up to 64 source groups, never new image bytes. Expiring the original media makes it unavailable. Exclude these indexes from logs and remove them when discarding a conversation.

### Managed OAuth store

Stage `bin/pantheon-connection` at `~/bin/pantheon-connection` (0755). It is a gateway client, **not an agent tool**. The client accepts `inventory '{}'`, `verify` plus one JSON profile or `remove` plus `{connectionId,generation}`. It sends a single request to `PANTHEON_CONNECTION_SOCKET` and atomically publishes a credential-free result. Only success prints `ok`. Run `inventory '{}'` before first use and after every provisioning change. The runtime checks the inventory on admission and submission. A missing or ambiguous route, changed generation, or incomplete `switching` revision fences generation. Reconcile stale `switching`, `removing` and lock files offline before admitting another writer.

On the provider side use an operator-controlled Unix socket (one process per accepted stream, stdin and stdout on the socket) with `/usr/bin/python3 -I /opt/pantheon/connections.py /etc/pantheon/connections.json`. Restrict access to the gateway and exclude agent tools, workspaces and other clients from the socket, state directory and management interface. Give the service read access to the exact profile snapshot and its own OAuth store; keep the loopback management secret out of the gateway. The private 0600 service policy contains:

* `accounts`: the inventory above with the additional CLIProxyAPI `type` per account, e.g. `codex`. Only attest capabilities after testing the exact upstream model and configuring the alias in OpenClaw. Reserve the `pantheon-` prefix exclusively for those per-file aliases, including across provider types and API keys.
* `authDir`, `port`, `managementKey`, `profiles` (absolute profile path), `gatewayUid` (numeric). Use a protected policy directory writable only by the authority. All provisioning and reauthorization must hold its `connections.lock` with exclusive `flock`; serialize changes to the gateway snapshot with its separate lock as well.
* `managed: true` **only** after moving to exclusive provisioning: every OAuth file is `pantheon-<id>-<generation>.json`, mode 0600, with a lowercase alphanumeric/underscore ID starting with a letter, and a fresh random 32-character lowercase hex generation. Never allow a login to overwrite an existing address or reuse a retired generation or alias. Refresh of the same authorization keeps its address. New logins require new addresses even for the same account. Disable independent login writers. A legacy shared store where another writer can replace a file by name is ineligible.

The authority compares the live file list and disk inventory, checks per-account model lists and alias mapping on verification, and requires a consumed decision and current non-use on removal. An unrecognized file blocks the operation. After a timeout, use inventory only; never retry the deletion. Before enabling this boundary, rehearse races, uncertain outcomes, proxy refresh, and readback with the actual deployment permissions. Keep it disabled if exclusivity or isolation cannot be guaranteed.

## Owner flow

Use «Подписки», «Модели», «Лимиты», «Какие модели доступны в GPT Team?», «Зевс, поставь себе medium», «Переведи всех на GPT Team» or «Пусть Сенека работает через OpenCode Go». Use «Скрой Kimi из лимитов» for display only, «Верни Kimi» to resume tracking, «Игнорируй OpenCode Go» to dismiss discovery. «Я больше не пользуюсь Kimi» stops selection after checking usage. The separate message offers single-use buttons for five minutes. Typed or transcribed confirmation does not remove a connection. Confirm each connection separately. Do not enable when another plugin can intercept management or when owner identity or original-update provenance is missing.

## Offline evidence vs activation

Run `bin/check-fixtures`, `node --test tests/{agent-profiles,image-context}.mjs` and both `tests/check-native-image-input` modes using `--patched --image` with a pristine local image. Run `tests/household-flow.mjs` and `tests/dialogue-runtime.mjs` with `PANTHEON_FIXTURE_PACKAGE` pointing at a disposable patched package in a disconnected namespace. `tests/proxy-route.mjs` and `python3 tests/proxy-authority.py` require `PANTHEON_FIXTURE_PROXY` pointing at the pinned binary there. Use only a disposable home and synthetic credentials.

For `node --experimental-transform-types --test tests/telegram-dispatch.mjs` use the bundle's Node, Python 3.12, an empty temporary `OPENCLAW_STATE_DIR`, a disposable `HOME` and a read-only mount of `bin/` at `$HOME/bin/pantheon-dialogue`. This exercises Telegram admission, the callback router, the dispatcher and embedded runs with a loopback Responses server. Transport checks do not prove live Telegram delivery, optical recognition or a calendar write. Follow the [activation gates](superpowers/plans/2026-12-20-team-vision.md#operator-gate-for-each-stage) before any production change.
