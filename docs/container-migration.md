# Migrate the native gateway to a container

Move OpenClaw, not CLIProxyAPI. Keep the proxy independently managed, with its own
configuration, credentials, data, release and rollback. This runbook stages and
rehearses the migration; it does not authorize production activation. Follow the
[recovery runbook](openclaw-recovery.md) for private backup handling and
[ADR 0007](adr/0007-recovery-without-deployment.md) for the separation between
packaging, recovery and activation.

## 1. Build the gateway image

Use a clean checkout, Docker with BuildKit and Compose, and a Linux `amd64` target.
[`deploy/releases.json`](../deploy/releases.json) is the source of truth: the
gateway-only build needs Node **24.21.0** and OpenClaw **2026.10.10**. CLIProxyAPI
**8.1.23** is pinned separately; upgrading the independent proxy is not a gateway
cutover step. From the checkout root, fetch and verify just the two gateway archives:

```bash
artifacts=$(mktemp -d) || exit 1
inputs=$(jq -er '[.node, .openclaw][] | [.file, .url, .sha256] | @tsv' deploy/releases.json) || exit 1
while IFS=$'\t' read -r file url sha; do
  curl --fail --silent --show-error --location "$url" --output "$artifacts/$file" || exit 1
  printf '%s  %s\n' "$sha" "$file" | (cd "$artifacts" && sha256sum --check -) || exit 1
done <<< "$inputs"
```

```bash
docker buildx build --platform linux/amd64 --load \
  --build-context artifacts="$artifacts" \
  -f deploy/container/Dockerfile -t pantheon-gateway:local .
```

The Dockerfile invokes `runtime.py --gateway-only` to recheck the hashes and
install as an unprivileged user. For a separate proxy upgrade, apply the same
checksum check to the manifest's `proxy` entry. The hashes cover release archives,
not the base image, OS packages or npm's transitive dependencies. npm needs
registry access at build time and can run upstream install scripts. Keep captures,
private config, integration artifacts and credentials out of build contexts and
image layers.

The gateway-only build stages the same pinned upstream package with the reviewed
[native image patch](adr/0009-native-image-input.md). On a pristine-chunk mismatch,
stop without publishing an image. Staging does not enable vision or change model
settings. Retain the previous whole reviewed image and its matching settings for
rollback instead of replacing files inside the image or running container.

Pin both Compose profiles to the full local image ID, not the mutable build tag.
Record this value privately and use it for rehearsal; retain the exact image that
passed for cutover and rollback:

```bash
image_id=$(docker image inspect --format '{{.Id}}' pantheon-gateway:local) || exit 1
[[ "$image_id" =~ ^sha256:[0-9a-f]{64}$ ]] || exit 1
export PANTHEON_GATEWAY_IMAGE_ID="${image_id#sha256:}"
```

Save by ID into a new private export directory with an existing parent:

```bash
mkdir -m 0700 /absolute/private/image-export || exit 1
(
  umask 077
  cd /absolute/private/image-export || exit 1
  docker image save --output pantheon-gateway.tar "sha256:${PANTHEON_GATEWAY_IMAGE_ID:?}" || exit 1
  sha256sum pantheon-gateway.tar > pantheon-gateway.tar.sha256
)
```

On the receiving host, put the archive and checksum in a private directory via a
trusted transfer. Set `PANTHEON_GATEWAY_IMAGE_ID` from the separately recorded
ID, without the `sha256:` prefix. Verify the archive before loading and confirm
that the expected image ID is present afterward:

```bash
(
  cd /absolute/private/image-import || exit 1
  sha256sum --check pantheon-gateway.tar.sha256 || exit 1
  docker image load --input pantheon-gateway.tar || exit 1
  loaded_id=$(docker image inspect --format '{{.Id}}' "sha256:${PANTHEON_GATEWAY_IMAGE_ID:?}") || exit 1
  test "$loaded_id" = "sha256:$PANTHEON_GATEWAY_IMAGE_ID"
)
```

## 2. Capture and prepare the state

Follow [recovery capture and encrypted backup](openclaw-recovery.md#2-prepare-a-consistent-recovery-capture).
Stage privately off-host. Capture all required paths at one verified point in time,
or quiesce **every writer** for the full copy in an approved window. Never mix a
live copy, separate database exports and workspace files from different times.
Keep SQLite databases with their matching `-wal`/`-journal` files (not transient
`-shm` files), all workspaces, agent history and sessions, job definitions and
saved enabled flags. Include referenced external state and existing standup
inputs in the same capture plan. Put the contents of the native Pantheon durable
state directory (standup receipts, checker baseline and dedupe) under
`state/pantheon-receipts/` in that same capture, **before** creating its manifest. Record
the expected paths and counts privately before sealing; a manifest cannot tell
you what was omitted. Do not copy installed runtimes, proxy auth stores or other
credential sources; supply credentials from the separate store only when approved.

Use `deploy/backup.py` with the encrypted off-host restic repository. Back up with
the actual capture time and check freshness as in the recovery runbook. Select a
completed snapshot and [restore and verify](openclaw-recovery.md#3-restore-and-rehearse-in-isolation)
it by full snapshot ID into a new absolute directory. Compare it to the private
source inventory and keep the verified restore offline. With Python 3.12 or later,
prepare a separate writable home in a new destination with an existing parent:

```bash
python3 deploy/container/prepare.py /absolute/recovered /absolute/new-home
export PANTHEON_HOME=/absolute/new-home
```

The prepared `$PANTHEON_HOME/.openclaw` becomes `/home/openclaw/.openclaw` in the
container. If present, `prepare.py` moves the verified copy of
`state/pantheon-receipts/` into `$PANTHEON_HOME/.local/state/pantheon`, mounted at
`/home/openclaw/.local/state/pantheon`. It does not change the offline restore.
An empty receipts mount is suitable only for a fixture or if there is no prior
Pantheon durable state. Verify both mounts and any external workspace paths are
accessible to the container user (`1000:1000`) without relaxing private file
permissions. Do not overlay a prior home, import persona templates or enable
anything during preparation.

## 3. Map native services and dependencies

| Native responsibility | Container migration prerequisite |
| --- | --- |
| `openclaw-gateway.service` | The gateway container takes over the foreground gateway process. Set `PANTHEON_CONFIG` to the absolute path of the reviewed private config outside `PANTHEON_HOME`; stage reviewed integration artifacts separately for the integration mount. Check state, UID, PATH, bind/auth, resource limits, log collection, configured agents, Telegram bindings/admission, tool policy and exact executable paths. Keep the old unit off the new host's startup path. |
| `cliproxyapi.service` | Keep its separate supervisor and restart controls. Configure a restricted route that the gateway can actually reach: the container's `127.0.0.1` is not the native proxy's loopback. Review model IDs, provider aliases and auth; keep the management interface private. Require one synthetic check from the gateway per contract, **Anthropic Messages** (base URL without `/v1`) and **OpenAI Responses** (base URL with `/v1`), using the configured provider contracts from the recovery runbook. HTTP health alone does not establish routing or authentication. |
| Proxy watchdog | Keep it outside the gateway lifecycle and able to observe proxy failure independently. Preserve its cooldown and restart only the proxy; do not make a proxy outage restart the gateway or both services. |
| Daily gateway restart | Treat any existing daily restart as a separate scheduled maintenance action targeting only the gateway. A container restart policy reacts to process exits or daemon lifecycle, not time of day. Decide separately whether to retain the schedule and what restart policy to apply; do not let an inherited timer or a restart policy defeat fencing. |
| Reminder exec and `owner-chat` | Stage the protected numeric `owner-chat` and reviewed per-agent wrappers outside the image. Check the image's links under `/home/openclaw/bin` resolve to the mounted files. Keep the wrapper-to-agent mapping and the exact container paths in each exec allowlist; never grant generic shell access instead. Verify the wrappers resolve their implementations and the pinned OpenClaw CLI. |
| Speech and other extensions | Supply reviewed artifacts/config outside the image: Groq transcription, the custom Yandex SpeechKit integration and any other required extensions. Check load/trust settings, executable paths and separate credential sources; an image build does not install or activate them. |
| Calendar MCP | Review the server artifact and lockfile, install from that lockfile, and point the MCP configuration at `/opt/pantheon/runtime/node/bin/node` inside the container. Provide auth and any writable auth state separately. The Calendar auth-check cron is a separate schedule from the MCP process and the OpenClaw scheduler: map its executable, credentials and alert route, and explicitly decide where its single instance will run. |
| `pantheon-check.timer`, other timers and host cron | Review each writer and alerting job separately. Use read-only `pantheon-status` first. Do not start the checker in initial rehearsal or reinitialize its baseline to fix missing state. Carry forward alert dedupe and uncertain dispatches. |
| `seneca-standup.timer` and laptop helpers | Collection, generation, SSH configuration and local receipts stay on the laptop. Pause submissions during cutover; do not move the laptop job into the gateway image. |

### Private config and integrations

Keep `PANTHEON_INTEGRATIONS` at an absolute path **outside the checkout and
`PANTHEON_HOME`**. The production overlay mounts the tree read-only at
`/opt/pantheon/private` and mounts `wrappers/` read-only again at
`/home/openclaw/bin/agents`. Use this layout. Only `wrappers/` and `owner-chat`
have fixed helper paths; wire extension, MCP and credential paths explicitly:

```text
/opt/pantheon/private/
  owner-chat                     real numeric owner chat ID; regular file, mode 0600
  wrappers/main/                 required by the image's owner command links
  wrappers/<agent-id>/           one directory per other configured reminder agent
  extensions/                    reviewed Groq and Yandex SpeechKit artifacts
  mcp/calendar/                  reviewed Calendar MCP artifact and lockfile
  credentials/                   protected credential files from the separate store
    telegram-bot-token            referenced by channels.telegram.tokenFile
    groq/                        Groq credential material, if file-backed
    yandex-speechkit/             Yandex SpeechKit credential material, if file-backed
    calendar/                    Calendar credentials that do not need to be writable
    gateway/                     gateway credentials, if file-backed
    proxy/                       gateway's proxy client credentials, not proxy auth state
```

Use the real existing owner chat ID from the protected source; do not fabricate one
or commit it. Supply `owner-chat` as a regular file, not a symlink; the overlay
bind-mounts it read-only at `/home/openclaw/bin/remind-impl/owner-chat`. Make it
and credential files readable only by the runtime owner (`1000:1000`), with
protected parent directories. Stage other
required credentials through reviewed file references or protected runtime
injection, not in Compose, Git, the image, the backup or a restored `.env`.
Keep auth state that needs to change (for example Calendar refresh state) on a
separate, reviewed writable mount rather than making the integrations tree writable.

The image's `/home/openclaw/bin/remind*` commands link to the wrappers mounted in
`/home/openclaw/bin/agents/main/`. Generate wrappers only into **new empty
destinations**: the installer itself will overwrite existing wrapper files. With
`PANTHEON_INTEGRATIONS` set to the private tree and its `wrappers/` directory
already created, repeat this for each reviewed reminder agent, starting with `main`:

```bash
agent_id=main
target="${PANTHEON_INTEGRATIONS:?}/wrappers/$agent_id"
mkdir -- "$target" || exit 1
REMIND_IMPL_DIR=/home/openclaw/bin/remind-impl \
  bash bin/install-remind-wrappers "$agent_id" "$target"
```

Set `PANTHEON_CONFIG` to the host path of the reviewed private config, outside the
checkout and prepared home. Compose mounts that file read-only at
`/run/pantheon/openclaw.json` and sets `OPENCLAW_CONFIG_PATH` to that container
path. In the rendered config, remap workspace/state paths to the actual container
mounts, extension and MCP paths to `/opt/pantheon/private`, the Telegram token
file to `/opt/pantheon/private/credentials/telegram-bot-token`, and executable
paths (including Calendar Node and reminder allowlists) to their container paths.
Use a reviewed proxy address reachable from the container, not the native
loopback URL. Do not use host config paths inside the container.

Validate the production definitions without starting anything. Substitute reviewed
absolute host paths; `config -q` checks the Compose model, not the private
OpenClaw config, file ownership or network reachability:

```bash
(
  export PANTHEON_HOME=/absolute/prepared-production-home
  export PANTHEON_CONFIG=/absolute/private/openclaw.json
  export PANTHEON_INTEGRATIONS=/absolute/private/integrations
  docker compose -f deploy/container/compose.production.json --profile production config -q || exit 1
  docker compose -f deploy/container/compose.production.json \
    -f deploy/container/compose.integrations.json --profile production config -q
)
```

**Intake gate:** The existing production intake differs from the repository's
receipt-aware intake. Treat adopting it as a separate change: compare behavior and
preserve the workspace's stored inputs and any durable server and laptop receipts.
Prove same-date/same-hash replay does not redispatch and that an interrupted or
unknown submission is not automatically resent. A legacy stored summary is not a
receipt; neither a receipt nor exit zero proves delivery.

Only after that change is approved, stage
[`bin/standup-container-intake`](../bin/standup-container-intake) on the **host** for
the trusted SSH account. It passes stdin and the approved intake arguments to
`standup-intake` inside the specifically named production container
`pantheon-gateway`; it is not copied into the image or used against rehearsal.
Docker access on that host is privileged; do not expose the socket to the gateway,
its agents or untrusted SSH users. Verify the target name, runtime user and durable
paths before changing the laptop's `SENECA_INTAKE` to the host bridge path. Keep the
old endpoint available for an approved rollback, not as a second active intake.

## 4. Rehearse, then make a separate cutover decision

Validate the rehearsal Compose model from the checkout root with the pinned image
ID exported and `PANTHEON_HOME` set to the prepared **rehearsal** home:

```bash
docker compose -f deploy/container/compose.json --profile rehearsal config -q
```

**Only after approval for an isolated rehearsal host**, start just the rehearsal
gateway. The profile uses `network_mode: none`, no published ports, and the
disabled rehearsal config. The gateway generates a rehearsal-only token internally
at runtime; never supply a production token. Keep `OPENCLAW_SKIP_CHANNELS=1`,
`OPENCLAW_SKIP_CRON=1` and `OPENCLAW_SKIP_GMAIL_WATCHER=1`. Do not mount production
config, tokens or integrations, enable units/timers or allow real provider traffic.
Keep native production running throughout rehearsal and leave its state alone.

```bash
docker compose -f deploy/container/compose.json --profile rehearsal up -d --no-build --pull never gateway
docker compose -f deploy/container/compose.json --profile rehearsal ps gateway
docker compose -f deploy/container/compose.json --profile rehearsal logs --tail 50 gateway
docker compose -f deploy/container/compose.json --profile rehearsal exec -T gateway sh -ec \
  'test "$(id -u):$(id -g)" = 1000:1000 && test -w "$OPENCLAW_STATE_DIR" && test -w /home/openclaw/.local/state/pantheon'
docker compose -f deploy/container/compose.json --profile rehearsal exec -T gateway \
  python3 -c 'import socket; socket.create_connection(("127.0.0.1", 18789), timeout=3).close()'
```

Inspect logs privately. The loopback socket check proves only that the gateway is
listening. Compare the mounted agent/workspace data, sessions and saved job flags
without running jobs. Verify the offline restore still matches its manifest.
Stop only the rehearsal gateway when done, or if any check fails:

```bash
docker compose -f deploy/container/compose.json --profile rehearsal stop gateway
```

1. Use synthetic data and local stubs for separate integration checks. Any real
   test-provider validation needs its own approval and network boundary as in the
   recovery runbook. Never send recovered history to a provider. No cutover until
   both proxy contracts and all required extensions, wrappers, schedules and the
   intake change have passed their approved checks.
2. Before any later approved cutover, pause laptop submissions, fence the native
   Telegram poller, scheduler, intake and other writers (including timers/cron and
   any automatic restart paths), then take a fresh consistent final backup and
   prepare a new home. Reconcile changes since rehearsal. Verify the reviewed
   production config and integration mounts, a single polling/scheduling owner,
   and the independent proxy path. Decide explicitly which automations may resume;
   do not replay pending jobs or uncertain submissions to test them. If a gate is
   unproven, stop and report it, with private details kept outside Git.
3. On rollback, fence the new gateway and intake plus their schedulers and restart
   paths **before** restoring native ownership. Preserve both sides' state; reconcile
   sessions, job runs/side effects, standup receipts and alert dedupe before resuming
   native writers or switching `SENECA_INTAKE` back. Do not blindly replay a job,
   resend a standup, replace newer state with the old capture or restart the retired
    bot. Keep CLIProxyAPI serving independently unless it has its own rollback decision.

## Manual image updates

Use this **after** the first approved cutover, never to move a native gateway.
The operator must have a current consistent backup, the previous image ID and a
rollback plan. Allow for a brief interruption. Don't run other deployments or
change configuration, mounts or services during the update.

One-time setup on the destination:

- Use a trusted operator SSH alias with a verified host key, noninteractive login
  and access to the local Docker socket. The host needs Bash, Compose, `jq`,
  `flock`, `timeout` and `sha256sum`.
- Install the reviewed executable `deploy/container/deploy-remote` and matching
  `compose.production.json` and `compose.integrations.json` in
  `/opt/pantheon/deploy/container/`. Keep these files under operator control.
- Put only the absolute paths `PANTHEON_HOME`, `PANTHEON_CONFIG` and
  `PANTHEON_INTEGRATIONS` in `/etc/pantheon/production.env` (regular file, mode
  `0600`, readable by the operator). Keep secrets in the separate private files.
  The existing `pantheon-gateway` must already be running under Compose project
  `pantheon-production`, using that project directory and both files in that order.

From the local checkout, run `make dev` on the intended changes, then `make test`.
Only proceed if both succeed. `make stop` leaves the image available. Set the SSH
alias in your shell and run:

```bash
export PANTHEON_DEPLOY_HOST=your-ssh-alias
make deploy
```

Compare the displayed image ID to the one printed by `make dev` and type the
exact alias to approve. The candidate is the last successful local startup in
this checkout, **not** the latest edits or tag. A failed build leaves the prior
candidate in place. `make deploy` does not rebuild, run tests or take a backup.

The command checks the running gateway and its mounts, transfers only the image,
then updates only the gateway. It verifies the image and a listener on container
loopback port 18789, not provider access or message delivery. Check integrations
and job ownership separately. If an update fails, inspect the destination before
retrying; there is no automatic rollback. The proxy, host tools, private files,
plugins and workspace templates are not deployed by this command.
