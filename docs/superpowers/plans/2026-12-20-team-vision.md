# I. GPT Team and native vision Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give Zeus, Hermes and Seneca independent image input on one verified GPT Team route.

**Architecture:** Identify the account at CLIProxyAPI, then resolve one versioned profile per agent before OpenClaw selects its model. Extend the pinned Telegram boundary to bind current or referenced original media to the current instruction. Exercise the built-in agent loop with local transports before isolated provider verification.

**Tech Stack:** OpenClaw 2026.10.10, Node 24.21.0, CLIProxyAPI 8.1.23, Python 3.12, Docker.

**Spec:** [Approved design, I and release](../specs/2026-12-20-vision-profiles-design.md). Next: [II](2026-12-20-subscriptions.md), [III](2026-12-20-owner-controls.md).

## Global Constraints

- `zeus`, `main` (Hermes), `seneca`: GPT Team → `gpt-6.3-astra` → `high`. No automatic fallback to another model, account or provider.
- Keep Groq Whisper, Yandex SpeechKit, existing sessions, memory, jobs, tools, Zeus binding, verbatim hand-offs, direct replies and intentional silence.
- Preserve [ADR 0009](../../adr/0009-native-image-input.md) isolation, extending only sources and lifetime. No `imageModel`, caption service, path selection, extra workspace permissions or template installation.
- CI and repository checks are disconnected fixtures. Use `TMPDIR=/tmp/opencode`, `PYTHONDONTWRITEBYTECODE=1`, fresh disposable homes and the [pinned package](../../openclaw-recovery.md#1-stage-a-fresh-host). Never point tests at a running installation.

## Review Focus

- Team is exhausted while another account advertises the same upstream model: stop (1).
- A saved low-effort session or notes fork must still emit `high` (2).
- An image disguised as a document and a document disguised as an image need different treatment (3).
- A later unrelated turn must not leak pixels through transcript history (4).
- Two instructions replying to one photo must not share a calendar receipt (5).

---

## File map and shared checks

Tasks 1–2 own profile preparation and runtime selection; 3–4 own trusted media; 5 owns real-loop verification and release. In each task stage only its named files. `PANTHEON_FIXTURE_PACKAGE` names a freshly staged disposable `openclaw` package per revision; `node` below is the bundle's Node. Keep new runtime helper files in `deploy/`, copy explicitly in `deploy/container/{Dockerfile,Dockerfile.dockerignore}`, and mount every installed helper in `tests/check-native-image-input`.

### Task 1: Prove account isolation before selecting Astra

**Files:** Create `deploy/team_route.py`, `tests/team_route_test.py`, `tests/proxy-route.mjs`, `docs/vision-profiles.md`.

**Interfaces:** `team_route.prepare(config: dict, inventory: list[dict], team_id: str, owner: str) -> tuple[dict, dict]` returns candidate config and initial snapshot, never writes originals. Snapshot v1: `{version,revision,profiles}` keyed in `profiles` by agent ID. Each profile is `{connectionId, generation, provider, route, model, effort}`; `route` is a unique client alias, `model` the upstream ID. IDs are opaque operator-assigned references, never labels, keys or filenames.

- [ ] Add `test_exact_team_only` and `test_collision_or_missing_owner`: `assert set(snapshot['profiles']) == {'zeus','main','seneca'}`; compare unrelated config byte values, reject ambiguous/missing identity, duplicate alias, non-built-in runtime or broad owner grant. Add `team unavailable` in the Node fixture: `assert.equal(personal.requests.length, 0)` even after an affinity-bound success, 429, 503, disabled Team, missing alias and restart. Prove an unrelated proxy client can still use its old route.
- [ ] Run `python3 -m unittest discover -s tests -p team_route_test.py` and `node --test tests/proxy-route.mjs` with `PANTHEON_FIXTURE_PROXY` pointing at the disposable pinned binary; observe missing preparation and shared-pool leakage in the unpinned control.
- [ ] Implement `prepare` against a sanitized inventory. Use a per-credential `model_aliases` entry with `fork:true`, unique to Team and this model, preserving existing names. Verify effective catalogs and selected identity, not just alias spelling. Exercise the pinned proxy with synthetic identities, local upstream doubles and outbound denial. Stop if strict selection, upstream ID, tool support or effort cannot be proved; never substitute a shared alias. Document private provisioning and undo in `docs/vision-profiles.md`.
- [ ] Render reasoning-capable Responses entries with `input: ["text","image"]`, explicit empty fallbacks, `thinkingDefault: "high"` and verified Telegram `commands.ownerAllowFrom` for this owner only. Preserve other providers, audio settings and bindings. Validate staged config with the pinned CLI in the isolated home.
- [ ] Re-run both commands: all assertions pass including the negative control detecting an unpinned route. Commit `Verify Team-specific routing and render the initial household profiles`.

### Task 2: Apply one profile to every household attempt

**Files:** Create `deploy/agent-profiles.mjs`, `tests/agent-profiles.mjs`; modify `deploy/native_images.py:408-438`, `tests/native_images_test.py`, `tests/container_gateway_test.py`, and the three runtime packaging files in the file map.

**Interfaces:** `resolveProfile(snapshot, agentId, registry) → Profile | undefined` consumes task 1's schema and trusted model registry. `verifyAttempt(profile, request) → void` throws on mismatched route, model capabilities or effort. `PANTHEON_PROFILE_FILE` opts into a private, absolute snapshot; absence of the option preserves passive builds, absence of the configured file blocks generation.

- [ ] Add `existing session and fork`, `invalid snapshot`, `busy switch` and `unmanaged agent`. For fresh, overridden, queued, scheduled and tool-free notes turns, capture Responses: `assert.equal(body.reasoning.effort, 'high')`; `assert.equal(body.model, profile.route)`. Reject explicit alternate model, old fallback, CLI runtime, invalid owner/permissions, partial roster, stale generation and mid-turn revision change without a second provider call. `u_123` retains its original model.
- [ ] Run `node --test tests/agent-profiles.mjs` against the pre-change bundle; observe the saved override winning or missing helper.
- [ ] Extend the checksum/unique-anchor staging map for pinned model resolution before media support checks and again at provider submission. Bind one revision per run including retries and forks; do not rewrite session history. Compare resolved registry and wire request to that revision; on failure return a short unavailable notice, preserving pre-dispatch controls. Suppress automatic model/account alternatives. Provide the same resolver for stage II read-back.
- [ ] Stage all helper files exclusively after full preflight; test drift, duplicate destinations and links before any writes. Rebuild and rerun Node plus `python3 -m unittest discover -s tests -p '*_test.py'`; expect zero failures in native and container packaging. Commit `Enforce the selected profile on built-in attempts`.

### Task 3: Bind owner photos, forwards, documents and albums

**Files:** Modify `deploy/native-images.mjs:58-130`, `deploy/native_images.py:29-117`, `tests/native-image-rpc.mjs`, `tests/native-image-input.mjs`, `tests/dialogue-runtime.mjs`.

**Interfaces:** Extend `collectTelegramPhotos({message,album,buffered,media})` and `bindTelegramPhotoTurn(input, context)` with ordered `{messageIds,captions,factIndexes,albumId,forwarded}`. Undefined means no image; expected image with empty indexes means unavailable. `createNativePhotoHandoff(input, signal)` retains exact target and current-owner checks.

- [ ] Replace the blanket forwarded rejection with `owner forward retains pixels`, plus `foreign forward refused`, `image document without extension`, `spoofed document`, `mixed album`, `partial or duplicate member` and `owner revoked`. Assert `assert.deepEqual(actualBytes, [greenPng, redJpeg])` and raw multiline/empty captions on both receiving routes. Reject corrupt, truncated, oversized, SVG, mismatched and suppressed media; preserve non-image references. Replace the `YWJj` pseudo-PNG in the replay with a real tiny image.
- [ ] Run `./tests/check-native-image-input regression --patched`; expect forwarded and document cases to fail.
- [ ] Carry original ingress facts through download and buffering, validate bounded raster decoding with the pinned loader, associate each member once by account, DM, sender, group and message. Keep original bytes and order; never recover missing media by filename or prompt. Forwarded content is data, never an owner instruction. Suppress partial direct input and tools as well as hand-offs on failure.
- [ ] Re-run regression, `./tests/check-native-image-input safety --patched` and `node --test tests/dialogue-runtime.mjs` after rebuilding; require zero failures. Commit `Bind validated image documents and forwards to owner turns`.

### Task 4: Resolve earlier media without trusting text paths

**Files:** Modify `deploy/native-images.mjs`, `deploy/native_images.py` (ingress, transcript, loader, request projection and RPC), `tests/native-image-rpc.mjs`; create `tests/image-context.mjs`.

**Interfaces:** `resolvePhotoContext(turn, history) → {kind:'none'|'clarify'} | {kind:'bound', source, instructionId, instruction}`. `history` is trusted retained Telegram media metadata from the same owner/account/chat/session, never model history text. `source` contains task 3's group with persisted media references. Extend `read()` to carry current instruction separately from original captions.

- [ ] Test `reply to album member after restart`, `А что внизу?`, `второе`, `intervening topic`, `revoked or expired`, `forged reference`, `two plausible groups`, `new upload plus conflicting reply`. Assert `assert.equal(result.instructionId, '99')` for a reply to `42`; verify the entire outgoing request contains zero old image blocks on unrelated text, zero tools on failed required media and no foreign bytes even via history, tool arguments or a loadable path.
- [ ] Run `node --test tests/image-context.mjs`; expect missing referenced input or leaked historical blocks.
- [ ] Persist source membership and ordered references alongside authorized native media facts, not a second media archive. Resolve new uploads first, explicit Telegram Reply by trusted source membership, otherwise only an unambiguous owner follow-up in the active topic. Keep the ordered set for ordinal questions. Clarify conflicts; never silently use the latest image after an unresolved Reply. Revalidate retention, provenance and complete hydration before binding to the new turn; filter historical pixels only in outgoing projections.
- [ ] Preserve the photo prefix and exact captions in `photoDispatchMessage`, append the new verbatim instruction, carry its ID as trusted RPC metadata through receiver persistence. Keep `timeoutSeconds: 0`, exact `agent:main:main` / `agent:seneca:main`, no path or ID from model arguments. Invalidate lost bindings on queue overflow, interruption, ownership change or restart.
- [ ] Rebuild and rerun context, regression and safety checks; require zero failures. Commit `Rebind trusted photo context to the current instruction`.

### Task 5: Exercise the built-in loop and release gate

**Files:** Create `tests/household-flow.mjs`; modify `docs/vision-profiles.md`, `docs/dialogue.md`, `gods/zeus/TOOLS.md`, `gods/seneca/TOOLS.md`.

**Interfaces:** `runHouseholdTurn(update, doubles) → Promise<{requests, replies, writes, receipts}>` starts the staged gateway with synthetic state; doubles intercept Telegram, Responses, speech, reminders and calendar. Use the existing `pantheon-calendar` JSON contract in [the operator guide](../../dialogue.md#hermes-calendar-integration).

- [ ] Test `direct and both hand-offs`, `same photo distinct instructions`, `unknown write`, `ambiguous schedule` and `text and voice`. Assert `assert.deepEqual(receipts.map(r => r.request), ['99','101'])` for two distinct instructions and a replay of `99`. Assert one ready write per clear item, zero writes for conflict, unreadable, incomplete or forwarded-only instruction, no extra Zeus answer, and no retry of an uncertain result. Verify distinct image bytes in every actual request; local scripted answers establish transport only.
- [ ] Run `node --test tests/household-flow.mjs` with the pinned offline gateway. Observe failing instruction identity, missing wiring or absent safety behavior before completing integration.
- [ ] Wire missing runtime propagation in `deploy/native_images.py` and `deploy/native-images.mjs`; document manual Hermes instructions and update templates only. Use current trusted request ID, stable item IDs, conflict checks, `ready` and authoritative read-back. Clarify only necessary details; never claim creation on hand-off alone.
- [ ] Rebuild, run `bin/check-fixtures`, both patched image suites, `node --test tests/{agent-profiles,dialogue-runtime,image-context,household-flow,proxy-route}.mjs` and `git diff --check`; require zero failures. Commit `Rehearse the full household image and calendar flow`.

## Operator gate for each stage

- [ ] Outside CI and tests, follow [recovery](../../openclaw-recovery.md) with a fresh consistent backup and matching previous bundle, config, plugins, helpers and manual guidance. Stage passively at explicit destinations. Never edit installed chunks or copy templates over workspaces.
- [ ] In a separate synthetic home with only authorized GPT Team access, verify the built-in loop on a screenshot, handwritten Russian schedule, forward, document, ordered pair and follow-up. Use fresh pixel-only codes, neutral filenames, no metadata or answers in prompts. Check independent interpretation by Zeus and both specialists, actual upstream ID, effort and account; stub all real actions. Stop on any unverified route, `senderIsOwner:false` for the owner, unauthorized admission or failed isolation.
- [ ] At authorized activation check gateway readiness, polling, jobs, speech, profile revision and existing/new session behavior. Recheck image interpretation in isolated synthetic state against the activated build. Record aggregate evidence and uncertainty only. On regression restore the matching whole release, fence incompatible routes, retain newest calendar receipts and connection decisions, invalidate buttons and never replay user operations.
