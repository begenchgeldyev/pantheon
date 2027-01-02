# Shared-agent runtime compatibility

This is the offline compatibility gate for [Hestia](superpowers/specs/2026-12-26-hestia-design.md),
not an activation procedure. The recovery build and the running installation
have different histories. The observed installation matched the `2026.12.20`
archive in all 13,767 top-level `dist/*.mjs` files. It had none of the staged
Pantheon helpers. Matching those files alone does not establish compatibility.

## Compared inputs

| OpenClaw | npm archive SHA-256 | Role |
| --- | --- | --- |
| 2026.10.10 | `e811c18281812a409e29a681ada7faf7100560020e144fbdf18889fab2c7cf06` | Patched reference at `f263a73` |
| 2026.12.20 | `7cfaf55ab0335a180c33bac718e5aaa260313c1d9bd07d677c8462712f14b46a` | Target for passive staging |

Both runs used Node 24.21.0 and CLIProxyAPI 8.1.23. The 24 reference modules
and 127 replacements are specific to October. December splits, merges and
minifies modules; counts do not correspond one-to-one. The patch checks package
name and version, real directories, single-link regular files, pristine hashes
and unique anchors before writing. Stage a complete copy: resolving symlinks to
another installation can run a different transcript reader in a SQLite worker.
Keep the staged dependency tree for exact replay; npm transitive inputs are not
locked by the three archive hashes.

Run the upstream package lifecycle **before** applying the patch. December's
launcher attempts to repair a pending install on startup, which fails on a
read-only mount. Its postinstall also prunes unrecognized distribution files.
`deploy/runtime.py` rejects both pending markers rather than publishing such a
bundle. The December schema retires `agents.defaults.heartbeat`; both rehearsal
configs disable cron and its triggers directly. Validate each with the staged CLI
and a fresh synthetic gateway token before starting any rehearsal.

The December CLI reports that Node 24.21.0 lacks the December 9 security
fixes and recommends 24.24.0 or later on Node 24. The original comparisons
above used 24.21.0. The release rehearsal pins 24.24.0; repeat the full replay
on the exact staged bundle before connecting it to production services.

## Behavior checked

| Boundary | December path and evidence |
| --- | --- |
| Ingress | `tests/hestia-runtime.mjs` exercises the Telegram monitor with a synthetic queue. Admission precedes both inspection and cached facts, including batches. Without the adapter the bound forum is closed; owner DMs and the existing group still reach native processing. Telegram requests `chat_member` as well as `my_chat_member`. A post-turn hook would already be too late. |
| Topics, tools, output | The same suite checks forum General (native ID 1), a future topic, a non-forum group, async gateway caller scope, cancellation through both final payload and queued message hooks, and rejection of forged owner buttons. These are hook capabilities; the caller policy and end-to-end routing require separate tests. |
| Shared tool presentation | OpenClaw otherwise defers `hestia` behind `dispatch_action`, which the shared boundary rejects. The staged harness selects the direct surface for Hestia only. This changes the native prompt route so existing topics drop the old tool listing without deleting history. `tests/hestia-runtime.mjs` exercises the saved listing and private agents; `tests/hestia-flow.mjs` uses the projected tool for a calendar request and checks the resulting reminder with a simulated Google transport. |
| Saved Hestia operations | The plugin accepts a string in `op`. An old topic may still have a fixed enumeration in its saved schema. When the matching live tool is present, OpenClaw replaces that definition at the next prompt checkpoint. The handler still checks identity, arguments and consent. The offline replay in `tests/hestia-flow.mjs` validates a route against a restored topic and checks the distance in the simulated Telegram reply. |
| Owner chat | `tests/telegram-dispatch.mjs` drives the native dispatcher and embedded runs with synthetic Telegram updates and a loopback Responses provider. Covers owner-only silence, explicit replies, failures, retries, profile selection, photo bytes, original instruction ID and calendar deduplication. `tests/dialogue-runtime.mjs` checks required results and tool-free finalization. |
| Recipient admission | `tests/handoff-preflight.mjs` pressures the real session store. December compacts at the embedded request boundary. A separately admitted Zeus Telegram hand-off can outlive the sender. Expired unrelated callers, revoked recipient sources and cancellation produce zero provider requests. The admission object retains its original native facts. |
| Images and recovery | `tests/native-image-input.mjs` and `tests/native-image-rpc.mjs` cover projection, native attachments, provenance, authority, persistence and history. `tests/hestia-runtime.mjs` additionally checks queue pressure, missing attachments and restart through the session store: a lost photo fails before enqueue and ordinary text resumes once. Gateway login and the enqueue sink are synthetic. |
| Profiles and proxy | `tests/agent-profiles.mjs`, `tests/household-flow.mjs`, `tests/image-context.mjs`, `tests/proxy-route.mjs` and `tests/proxy-authority.py` check pinned routes, stale generations, provider projection, proxy verification and readback using synthetic credentials. |

The isolated research replay also requires `deploy/zeus-research.mjs`, the
pinned search runtime, output normalizer, hosted Ollama provider, stream and
guarded-fetch modules in `deploy/native_images.py`. The async check is scoped
to the research request and runs after DNS, immediately before dispatch.
`tests/zeus-fixture.mjs` replaces remote lookup I/O and provides a loopback
Responses server. `hestia-flow.mjs` uses the real admission and registered tool,
substituting Hestia's turn facade, Telegram sink and specialized service.
See [provider and catalogue inputs](hestia.md#one-time-public-questions).

Native modifying hooks alone are insufficient: exceptions may be swallowed.
The staged guard requires explicit approval for shared outbound payloads even
with an empty hook registry. The batch replay checks absent, throwing and
negative checks, errors inside registered hooks, and alternative Telegram
address spellings in both the final and queued paths. It stops before transport;
rechecking authorization at the actual effect is a separate release requirement.
For private replies to an unavailable photo, the pending-question test checks
that only ordinary text can be claimed as the answer to an unrelated question.

## Reproduce offline

Use the [recovery procedure](openclaw-recovery.md) to stage in a fresh directory.
In a disconnected namespace mount **only** the disposable bundle at
`/opt/pantheon/runtime`, the checkout read-only at `/repo`, `deploy/releases.json`
at `/releases.json`, `tests/native-image-rpc.mjs` at `/native-image-rpc.mjs` and
the verified npm archive at `/fixture.tgz`. Use a fresh writable `/tmp` with
`/tmp/opencode`, an empty home and state directory, and a read-only mount of
`bin/` at `$HOME/bin/pantheon-dialogue`. Use Python 3.12 and no host credentials.
Start each command with fresh writable storage and the following environment:

```bash
cd /repo
export HOME=/tmp/home TMPDIR=/tmp/opencode OPENCLAW_STATE_DIR=/tmp/home/.openclaw
export PATH=/opt/pantheon/runtime/node/bin:/usr/bin:/bin PYTHONDONTWRITEBYTECODE=1
export PANTHEON_FIXTURE_PACKAGE=/opt/pantheon/runtime/node/lib/node_modules/openclaw
export PANTHEON_FIXTURE_ARCHIVE=/fixture.tgz
export PANTHEON_FIXTURE_PROXY=/opt/pantheon/runtime/proxy/cli-proxy-api
openclaw --version
for config in deploy/{,container/}openclaw.rehearsal.json; do
  OPENCLAW_GATEWAY_TOKEN=synthetic-fixture-token-not-secret OPENCLAW_CONFIG_PATH="/repo/$config" openclaw config validate
done
node --experimental-transform-types --test --test-concurrency=2 tests/{hestia-runtime,agent-profiles,image-context,dialogue-runtime,proxy-route,household-flow,handoff-preflight,telegram-dispatch}.mjs
python3 tests/proxy-authority.py
node tests/native-image-input.mjs regression --patched
node tests/native-image-input.mjs safety --patched
node --experimental-transform-types --test tests/hestia-flow.mjs
```

The reference comparison uses the October bundle and matching manifest, without
the December-only `hestia-runtime` suite. `tests/runtime-chunks.mjs` maps the
fixture imports between the two releases. It is not a runtime loader.

For the Docker image checks, set `PANTHEON_FIXTURE_ARCHIVE` on the host to the
absolute path of the verified npm archive. Pass the immutable ID of a **pristine**
local image, with the same package and Node layout as above. The wrapper applies
the patch on temporary copies and mounts the resulting files read-only.

```bash
tests/check-native-image-input regression --patched --image "$image_id"
tests/check-native-image-input safety --patched --image "$image_id"
```

## Comparison results

At `d226545` the disconnected reference passed 31 Node checks. The disposable
December candidate passed 46 (including the target suite and the additional
in-flight revocation test). Both passed 62 image regression cases and 12 image
safety cases. The separate CLIProxyAPI authority fixture passed. The repository
fixture runner passed all 11 lanes. These counts describe the compatibility
comparison before the read-only installation check.

Independent review of `d226545` identified missing-photo question handling,
unconditional rejection of unrelated Telegram updates without an adapter, and
best-effort outbound hooks. The follow-up review of `f461417` confirmed all
three fixes. The 43 checked modules (131 replacements) and four helpers produced
by the release patch were byte-identical to that candidate's staged files.
The Docker wrapper passed 62/62 regression and 12/12 safety checks with an
offline pristine December image and temporary patch mounts. `bin/check-fixtures`
passed all 11 lanes, including 72 deployment and 85 reliability tests.

Finally, `deploy/runtime.py` staged all three archives with a prefilled disposable
npm cache and networking disabled. Mounted read-only, the resulting bundle
reported `OpenClaw 2026.12.20 (23b5b23)`, validated both rehearsal configurations
and passed 48/48 Node integration checks, the proxy authority check, 62/62
regression and 12/12 safety checks, with no skipped cases.

These checks use no Telegram transport, real calendar, production sessions or
provider credentials. They do not prove group visibility, delivery, OCR quality,
calendar mutation or model availability. Apply the [single release gate](superpowers/specs/2026-12-26-hestia-design.md#single-release-gate)
before any operator-approved change.
