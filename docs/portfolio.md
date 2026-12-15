# Portfolio monitor and Zeus reports

Both components are passive. Run the monitor on a host independent of the site with a working System Agent sender. No persona edits or model-based routing are needed. The fixed site origin is `https://begenchgeldyev.com`. The site must serve contract version 1. The installer only copies files to explicit absolute destinations. Stage into fresh directories first.

```sh
stage="$(mktemp -d)"
bash bin/install-pantheon-helpers portfolio-monitor "$stage/bin" "$stage/units"
bash bin/install-pantheon-helpers portfolio-plugin "$stage/plugin"
```

The monitor unit expects `%h/bin/pantheon_ops/portfolio.py`, Python with the Asia/Tomsk timezone database, and the same OpenClaw executable as the System Agent. For a restored installation set `PANTHEON_NATIVE_EXECUTABLE` in the monitor unit's drop-in to the absolute path of the restored OpenClaw executable. Otherwise the unit resolves `openclaw` on PATH. Both components use the positive numeric owner chat in `~/bin/remind-impl/owner-chat`. Keep configuration files private to the service owner, mode 0600, under protected directories. Keep credentials and the owner ID out of prompts, repositories, command lines and logs. Telegram's Bot API requires the token in its HTTPS request path. Disable URL tracing on that path.

## Monitor

1. Rehearse with temporary state, synthetic HTTPS responses and a recording sender. Confirm the sender still works when the model and site host are unavailable. Authorize the real unit separately. A monitor with no scope files performs only public checks. Home, Resume and the Projects HTML, JSON and htmx group run every five minutes. Each failed target gets one retry after 30 seconds.
2. Place the dedicated site `PANTHEON_EVENTS_TOKEN` in `~/.config/pantheon/portfolio-events` for the ordered long poll. Restart the monitor after changing which scopes exist. The feed carries sequence numbers, a generation, time, origin and outcome. The first failed visitor request opens an incident. A model-only success cannot clear a real visitor failure. Verify first sender attempt within five seconds under healthy conditions.
3. Only with the feed configured, supply `PANTHEON_CHECK_TOKEN` in `~/.config/pantheon/portfolio-check`. The scheduler calls the site's empty POST once per three-hour slot. The site persists a second slot reservation, submits the fixed question “Reply OK” without tools, system instructions, history or Resume, and emits the result on the feed. A duplicate slot is never retried.

Inspect `~/.local/state/pantheon/portfolio/monitor.json` on the monitor host. It holds the cursor, gaps, health timestamps, open incidents and notice attempts. A stale or missing feed gives unknown status. Reconcile `uncertain` notices manually. A claimed notice with lost acknowledgement is never automatically repeated. A `sent` receipt only records platform acceptance. Verify authorized tests with the actual sender before relying on alerts.

## Owner reports

The private plugin uses `~/.config/pantheon/portfolio-token` matching `PANTHEON_ANALYTICS_TOKEN`. Keep that credential off the monitor. Do not expose it to ordinary agent workspaces, tools or recovery captures. Use a protected execution boundary if the host lets arbitrary agents read service configuration.

Keep `verifiedIsolation` false outside an isolated test gateway until the release checks below pass. OpenClaw 2026.10.10 lacks a raw ingress hook. Use the plugin's [HTTP route](https://docs.openclaw.ai/plugins/sdk-channel-plugins) ahead of the [native Telegram webhook](https://docs.openclaw.ai/channels/telegram). Polling bypasses the filter and is unsupported.

1. In a disposable gateway set `account` to the owner-facing Telegram account ID. Include every other Telegram account on that gateway in `additionalAccounts`. Set `verifiedIsolation` true for the rehearsal. Use one private, unique, random [Telegram secret](https://core.telegram.org/bots/api#setwebhook) per account, 32–256 base64url characters. Store each as `~/.config/pantheon/portfolio-webhook-<account>` with mode 0600 and set the matching `webhookSecret` on the native account.
2. Before connecting any bot, create `~/.config/pantheon/portfolio-retries-<account>` for the owner-facing account on persistent storage, owned by the gateway user with mode 0700 under a protected parent. The plugin reserves an empty file named by Telegram update ID and original message timestamp before any private webhook relay. No text, owner ID, request reference or report context is stored. The directory is append-only in normal operation: it grows by one empty marker per private update and has no automatic expiry. Preserve it across restarts and in consistent recovery captures; do not prune it or substitute an empty or older copy while the same bot can retry updates. If the directory is missing or unsafe, direct private messages on that account return a retryable error instead of reaching OpenClaw. For an upgrade without a ledger or a recovery with a missing or stale ledger, keep ingress fenced until old webhook updates are drained or explicitly discarded.
3. Route only the exact external `webhookUrl` path `/portfolio/telegram/<account>` to that plugin route on the gateway. Preserve the secret header. Block all direct external access to the native `webhookPath`, which must be `/telegram-webhook` on the loopback gateway at port 18789. Disable request dumps and body logging. Replay synthetic requests locally before connecting any bot.
4. Use the same private token file for the owner-facing Telegram bot's native tokenFile and `~/.config/pantheon/portfolio-bot-<account>` (0600). Reports go directly to that bot's [sendMessage](https://core.telegram.org/bots/api#sendmessage) with the verified owner chat ID, plain text, content protection and link previews disabled. Keep this secret and the report credential outside recovery captures. Neither a private reply nor a delivery error goes through OpenClaw's final response pipeline. A retry of a failed webhook relay reuses the pending reference for up to 30 seconds in the same process. After that or after a restart, the retry is acknowledged without forwarding. An uncertain outbound send is never retried automatically.
5. Confirm that the gateway sees only a short-lived request reference in place of each private question, and that structured quotes and forwards are removed on every account. The dispatch hook requires a matching message ID, owner, account, private conversation and `agent:zeus:main`. Check delivery only to that peer. A follow-up repeats site reads using the report context captured at ingress. If that context has expired at dispatch, the plugin asks the owner to specify the topic and period again without querying the site.

Use a unique fictional transcript marker. Test group, other agent, web, scheduled, forwarded, quoted, edited, stale, replayed and revoked-owner inputs. Confirm the gateway deduplicates updates across restart. Check subsequent ordinary turns, outbound routing, logs, summaries, indexes, normal sessions and a restored synthetic backup. Review [recovery isolation](openclaw-recovery.md). Keep the credential absent and the plugin disabled if any check is inconclusive, including automatic session persistence of handled replies. Telegram copies and backups have separate retention.

Example questions include “Сколько посетителей сегодня на сайте?”, “А вчера?”, “Какой проект самый просматриваемый за неделю?”, “На какие ссылки кликают?”, “Откуда пришли посетители?”, “Покажи список посетителей сегодня” and “Покажи профиль <32 hex digits>”. “Дальше” rereads the report for the next part or page. Dates use Tomsk time. Specify ISO dates for custom ranges. Collection gaps and expired details limit supported answers. Visitor counts estimate distinct browsers. A person using two devices can count twice.

## Rollback and tests

Stop the affected service or disable the plugin and remove its scope file before revoking the corresponding site credential. Preserve the monitor ledger and site journal for reconciliation. The website can pause profile collection independently. Never activate a unit, send real messages or run real model probes in tests.

```sh
export TMPDIR=/tmp/opencode PYTHONDONTWRITEBYTECODE=1
python3 -m unittest discover -s bin/pantheon_ops -p 'portfolio_test.py'
bun test plugins/pantheon-portfolio
bash bin/install-pantheon-helpers.test.sh
```
