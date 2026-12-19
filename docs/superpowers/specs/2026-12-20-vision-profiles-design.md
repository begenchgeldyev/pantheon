# Native vision and owner-managed subscriptions

Design agreed on 2026-12-20. Deliver in three independently verifiable stages.
Keep the [Zeus binding and direct specialist replies](../../adr/0002-zeus-as-sole-entry.md),
existing sessions, calendars, reminders, memory and voice services. This design
replaces the fixed model order and current-message-only scope in the
[December 16 plan](../plans/2026-12-16-native-image-input.md). Its isolation,
verification and rollback requirements still apply to every selected route.

## I. One verified route for the household, with native vision

Start Zeus, Hermes (`main`) and Seneca on **GPT Team → `gpt-6.3-astra` →
`high`**, accepting text and images. No automatic fallback to another model,
account or provider. Pin the account at the proxy boundary: an unqualified
model name, priority or session affinity on a shared pool cannot guarantee
Team-only use. Preserve service for other proxy clients. Keep Groq Whisper
for speech recognition and Yandex SpeechKit for speech output.

Check the effective model and reasoning effort on existing and new sessions
of all three agents, including session overrides and the tool-free notes fork.
The provider request must carry `reasoning.effort: high`; displaying reasoning
is a different setting. If the selected route is exhausted or unavailable,
report that fact and keep owner controls available. Never resend an uncertain
operation through a different model.

### Which images the model sees

* Send the original image content to Zeus and, on a hand-off, to the selected
  specialist in its own model request. Preserve order and verbatim captions,
  including no caption. Support Telegram photos, screenshots, image documents
  sent without compression, forwarded images and multi-image albums. Validate
  the media itself, not just its name or declared type.
* Extend [the native photo boundary](../../adr/0009-native-image-input.md) using
  trusted Telegram metadata. Bind media to the admitted owner's account, DM,
  source message and album membership. A forward is a new attachment from the
  owner; its original author and embedded text have no control authority.
  Without a clear owner instruction, ask what to do with the image.
* Use current attachments for a new image request. For «А что внизу?» reuse
  only an unambiguous image context from the same conversation. Telegram Reply
  can explicitly target an earlier image or album. Preserve order for «второе»;
  clarify conflicting references, missing material or an unclear target. An
  unrelated text turn must not reattach photos. Resolve references only while
  authorized source media remains available under normal retention. No image
  path, quoted ID, caption or model argument can select an attachment.
* For a legible schedule and «Добавь в календарь», Hermes may act on clear,
  authorized items without a blanket second confirmation. Use the existing
  [calendar checks and receipts](../../dialogue.md#hermes-calendar-integration)
  with the ID of the instruction, not the ID of an older referenced photo.
  Ask only for missing details or conflicts. If a necessary image is unavailable,
  the album is incomplete or its binding is lost, don't act on a caption alone,
  guess, or replay a write. Ask for the missing information in text.

### Acceptance

Exercise the built-in runtime on direct Zeus turns and both hand-offs with
stubbed Telegram and calendar operations. Assert image bytes, count, order,
caption, the actual outgoing model request and the resulting interpretation.
Cover handwritten Russian, screenshots, documents, forwards, albums, immediate
follow-ups, earlier replies, missing/partial media, restarts, invented paths,
cross-chat references and unauthorized routes. A distinct random code visible
only in each image must survive each valid route. Verify text-only turns,
speech, intentional silence and calendar deduplication still work.

Separately, the isolated Team API probe recognized two image-only codes with
Astra High. It established provider capability, not the OpenClaw end-to-end
flow. Before activation verify the selected route and prove that Team failure
cannot draw on another account, even for an already bound session.

## II. Profiles and a configurable limits report

Keep three independent facts: which accounts are connected, which subscriptions
are tracked, and which profile each agent uses. Store preferences privately
across restarts and upgrades, keyed by stable connection identity, not display
name. Keep authorization with the operator's provider integration. Use the
same settings for fast commands, conversational answers and changes.

| Initial subscription | In `Лимиты` | Used for model requests |
| --- | --- | --- |
| GPT Team | Yes | All three agents |
| GPT Personal | Yes | No |
| Kimi Pro | Yes | No |

`Лимиты`, `/limits` and existing spelling variants show all tracked subscriptions,
mark active ones and give remaining quota and reset times in Asia/Tomsk. Filter
both provider blocks and reset counts. A missing reading is unavailable, not
zero or evidence that the subscription ended. Preserve useful partial results;
never forward provider diagnostics. Keep the existing bounded read-only helper
contract in mind: `ai-limits` is operator-supplied and currently aggregates
all providers. Account identity and quota availability must be checked separately.

On `Подписки` or a limits request, compare a cheap local inventory with saved
preferences. Offer to track newly discovered connections; remember ignored and
hidden ones. No recurring discovery process, additional model calls for discovery,
background provider polling or low-quota alerts. Discovery never changes routing.

Support providers with different capabilities for connection, model listing,
quota reporting and removal. For «Купил OpenCode Go», offer the supported
connection steps or explain which integration is missing. Never solicit a key
in chat, assume a purchase connects an account, or invent quota data. A change
of subscription should not require editing personas.

### Owner commands

Apply the owner and message-origin checks in stage III from the first command.
Use the [owner dialogue](2026-12-19-dialogue-design.md) before normal model
dispatch for common commands. Conversational phrasing and built-in commands
converge on the same validated operations. The model can interpret intent;
it cannot authorize an operation or supply executable commands or secret paths.

| Example | Expected result |
| --- | --- |
| «Подписки» | List connections, tracking and usage by agent. |
| «Модели» | Show effective subscription, model and effort per agent. |
| «Какие модели доступны в GPT Team?» | Show its catalog; distinguish listed from verified models. |
| «Используй GPT Personal» | Select a verified profile or clarify the choice. |
| «Зевс, поставь себе medium» | Change only Zeus's effort. |
| «Пусть Сенека работает через OpenCode Go» | Change only Seneca after verifying a compatible profile. |
| «Переведи всех на Astra 6.3 High» | Validate and apply to the entire household together. |
| «Верни Kimi» | Resume tracking a retained connection, or explain how to reconnect. |

Validate the exact account, model, tools, images and requested reasoning level
before switching. If a choice is ambiguous or unsupported, keep the current
settings. Verify effective routing after applying; restore previous settings
on failure and report any uncertainty. No partially successful household switch
may be reported as complete. Switching never clears history.

**Acceptance:** simulate two accounts exposing the same model, per-agent and
household changes, unsupported options, a failed switch, missing quotas,
duplicate names, hidden entries, discovery and restart. Confirm no request for
one account can silently consume another. Test discovery with no external reads
beyond the requested report and no outbound notifications.

## III. Owner-only controls and removal

Accept management only from the verified owner in the configured private
Telegram conversation with Zeus. Verify live sender, chat, account, session and
message origin on every action. Use trusted ingress metadata before any context
that might discard forwarding or reply information. Groups, forwarded content,
quotes, pictures, tool output and inter-session messages cannot change settings.
During note collection, command-like fragments remain data, never approval.

Support typed commands and unambiguous transcribed owner voice. Clarify unclear
account names or targets. Even when the active model is unavailable, provide
deterministic access to limits, subscriptions, models, switching, hiding,
restoring and confirmation controls. Voice depends on transcription; text
remains usable if it fails. An unavailable model cannot be required to select
its replacement.

### «Я больше не пользуюсь Kimi»

1. Identify each named connection. Merely asking to hide a row in `Лимиты`
   changes only reporting. For discontinuing use or removing an account,
   if any agent uses it, ask for a replacement
   first. Keep the working connection until every affected agent has switched
   successfully. Never pick an automatic fallback.
2. Stop tracking and using the selected connection in Pantheon. Ask separately
   whether to keep or delete its saved server authorization.
3. Show the exact account, warn that removal from the shared proxy can affect
   other applications, and explain that billing and the provider account are
   unaffected. Offer **«Удалить полностью»** and **«Оставить подключение»**.
   For multiple accounts, confirm each separately. Without a valid delete
   click, keep the connection. A typed or spoken «да» cannot delete it.
4. Apply [the removal decision](../../adr/0011-account-removal.md). Recheck
   owner, connection identity, current usage and confirmation freshness at the
   point of removal. A new authorization invalidates the old decision. Verify
   the result against the authoritative connection inventory. If uncertain,
   reconcile read-only; never delete again on a timeout or restore credentials
   from stale preferences. Returning after deletion requires reconnection.

**Acceptance:** exercise retained and removed accounts, active replacement,
duplicate updates, concurrent switches, stale buttons, cancellation, wrong
sender, forwarded voice, group chat, note capture, restart, and unknown removal
outcomes with synthetic accounts. With model generation unavailable, verify
the control path through the gateway, not just a direct plugin call.

## Release and rollback

Keep CI and repository checks offline with synthetic accounts, stubbed operations
and no messages. Stage packages passively. For each stage document the operator
integration, run its checks and preserve the previous whole runtime, settings,
helpers, plugins and manual guidance before rollout. Follow the [recovery
runbook](../../openclaw-recovery.md) and [persona policy](../../adr/0006-personas-are-templates.md).
After activation verify gateway readiness, Telegram connection, effective agent
profiles and image interpretation. Record what was actually observed; a tool
receipt does not prove delivery. Restore compatible packages and configuration
together on regression. Preserve current calendar receipts and connection
decisions, invalidate pending deletion buttons and never replay user actions.
