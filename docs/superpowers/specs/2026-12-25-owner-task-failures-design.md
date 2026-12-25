# Warn only on confirmed task failure

Agreed design for the owner's private Telegram chat. Not deployed. This replaces the
[earlier rule](2026-12-06-silent-handoff-design.md) to report uncertain outcomes.

## Why the warning was misleading

On 25 December (Tomsk time), Hermes accepted the calendar hand-off at 12:55:31.
Zeus ended with `NO_REPLY` at 12:55:34. Telegram acknowledged a text send at
12:55:36 and another from Hermes at 12:58:35. The screenshot shows the English
fallback followed by the answer. The first turn ended; the task was still running.

The installed OpenClaw 2026.10.10 runner lacked both `pantheonIntentionalSilence`
checks in [the staged patch](../../../deploy/native_images.py). Those checks cover
accepted hand-offs, not the outcome of the specialist's work.

## Decision

Keep normal answers, including direct specialist replies. Add no reaction, progress
message or timer. Silence does not prove receipt or progress. Never retry the task
automatically because an answer is missing.

Zeus replies once in Russian to the original message only when Zeus, Hermes or
Seneca confirms the task failed and nobody has already explained that failure.
Say what failed, not what the runtime did. For example, after a definitive calendar
rejection: «Не удалось перенести встречи: календарь отклонил изменения».

## Implementation and offline verification plan

1. Replay the accepted hand-off followed by `NO_REPLY` through both immediate and
   queued paths in [the Telegram fixture](../../../tests/telegram-dispatch.mjs).
   Verify the existing staged fix first: no fallback, later answer unchanged.
2. Keep the task outcome separate from reply accounting. Correlate a specialist's
   final result and any explanation with the original owner request and hand-off.
   Use trusted outcome evidence, not message wording. Without a reliable match,
   the outcome is unknown. Suppress the generic missing-reply notice only in scope;
   preserve internal errors and never record silence as a successful send.
3. Exercise Zeus directly and both specialists with synthetic results. A definitive
   refusal that prevents the task warrants one warning. A repeated result or an
   existing explanation must not produce another. An unrelated request must not
   suppress it. Verify no warning for slow work, timeout alone, a crash with unknown
   effects, an empty reply, or a verified change whose confirmation failed.
4. Verify unchanged group and non-owner behavior, no extra sends or task retries,
   and no live service access. Staging and activation require separate approval.
