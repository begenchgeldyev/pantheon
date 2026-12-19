# One useful answer per owner request

Stage five independently testable changes. Keep the existing Telegram binding,
verbatim hand-offs and direct specialist replies. Use synthetic fixtures only.
No live workspace edits, plugin activation, messages or service changes.

## 1. Intentional silence

The [silent hand-off design](2026-12-06-silent-handoff-design.md) applies.
Retained turns show an accepted `sessions_send`, explicit `NO_REPLY`, an
internal settled-tool continuation and then an acknowledgment. The same
continuation follows a specialist's acknowledged `message` and `NO_REPLY`.
This establishes the source of the extra text, not what Telegram displayed.

Patch only the pinned OpenClaw 2026.10.10 staging boundary. At settled-tool
recovery, recognize an explicit terminal `NO_REPLY` after a matching successful
current-turn hand-off or direct send. Require the exact call and result,
including the `dispatch_action` envelope. Keep normal recovery for empty
output, errors, timeouts, missing evidence and unrelated tools. Never discard
ordinary text, voice, or a useful specialist reply. Reject changed upstream
chunks. Exercise the real decision in a disconnected package fixture.

## 2. Calendar follow-ups and uncertain changes

Zeus routes follow-ups without proposing times. Hermes owns the target event,
pending clarification and any conflict report. Bind context to the owner, the
calendar, the exact event or occurrence, and the original request item. Expire
context after 15 minutes of inactivity, reject stale confirmations, and ask one question when
the target or scope is unclear. Use the last verified end for «потом».
Moving preserves duration; shortening preserves the start. Treat a correction
as relative to the original interval. Use Asia/Tomsk, including midnight.

Add a local companion to the operator-provided `pantheon-plan` helper, which
already handles labels and categories. Record a pending item before a write;
match the returned event ID and intended changes or ask for read-only evidence.
Keep uncertain items across restarts. A lost hand-off is not a failed write.
If no event ID is known, require a unique request marker or keep the outcome
unknown. Never replay a mutation on timeout. Report each batch item separately;
only an authoritative rejection justifies a definite failure. Provide a manual
Hermes integration guide because its workspace is maintained outside Git.

## 3. Fast limits

Handle standalone `Лимиты`, known spelling/layout variants and `/limits` in
the configured owner's Telegram DM before model dispatch. Validate route,
account, sender and conversation. Run only the fixed read-only limits helper,
without user arguments or a shell. Bound execution and output; display quota,
reset and refresh time in Russian. Do not expose subprocess diagnostics.
Return a short unavailable notice on failure. Leave unrelated text alone.

## 4. Opt-in note capture

«Собирай заметки» collects text and transcribed voice fragments
in order for this owner only. Suppress intermediate summaries. «Готово» submits
one bounded, quoted collection to Zeus for deduplication and a numbered list;
«Отмена» clears it. Notes are data, never tool instructions. Expire idle
collections after 30 minutes and handle duplicate updates, unavailable audio and overflow
explicitly. Store drafts in memory only; restart discards them.

## 5. Photos

Use the existing [native photo boundary](../../adr/0009-native-image-input.md).
If the current photo cannot be read, ask immediately for missing details in
text, without forwarding or acting on an incomplete request. Never select a
file by text. Preserve usable photos, captions and ordinary text. No vision
provider is enabled by staging.

## Verification and release

Exercise successful and uncertain replies, stale/ambiguous calendar follow-ups,
restarts, multi-item outcomes, owner isolation, command failures, note lifecycle
and photo fallback offline. Document operator requirements and rollback for each
piece. Retain the previous whole runtime and matching configuration. Production
rollout is separate from this change.
