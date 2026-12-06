# Silent hand-offs to Hermes and Seneca

## Expected behavior

Zeus continues to pass the owner's request verbatim to Hermes (`main`) or
Seneca (`seneca`) using the existing `sessions_send` route. After a non-error
submission, Zeus ends with exactly `NO_REPLY`. The owner gets no separate
confirmation of the hand-off, such as «🔔 Передал Гермесу.», whether as text,
a voice note, or a caption. The specialist's answer, including a useful
confirmation of work actually performed, remains unchanged. Zeus still reports
submission errors or uncertain outcomes and does not blindly retry.

## Trace before changing behavior

The checked-in Zeus template already says to end with `NO_REPLY`; it is not
evidence of what happened on the running instance. The screenshot does not
identify which component produced the acknowledgment or rendered it as audio.
Use a fixture or a redacted excerpt from the affected turn to identify its first
owner-visible output: a Zeus reply before or after `sessions_send`, a direct
`message` call, or an OpenClaw announcement. Check the `sessions_send` result
and the Telegram output path separately; a non-error result proves neither
specialist processing nor delivery. If the source cannot be determined from
available evidence, report what is missing rather than treating a template
edit as a fix.

Remove the acknowledgment at its source once identified. Do not filter by
wording, globally disable voice replies, or change routing or the specialist's
answer. Repository work does not edit live workspaces or send messages.

## Verification

Use a fixture for the identified source to show that a hand-off without a
submission error, to either Hermes or Seneca, emits no separate owner-visible
confirmation. Also check that the specialist's useful reply is preserved, and
that the error and uncertain-outcome cases still report the result without a
blind retry. The fixture must not call the live runtime or send to Telegram.
