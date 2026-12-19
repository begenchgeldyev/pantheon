# Owner-only management

Implement [stage III](../specs/2026-12-20-vision-profiles-design.md#iii-owner-only-controls-and-removal) with the [subscription store](2026-12-20-subscriptions.md).

- [ ] Test live owner/account/chat/session matching, original text and voice, duplicate updates and note collection in `plugins/pantheon-dialogue`. Reject forwarded, replied, edited or mixed inputs before intent parsing.
- [ ] Patch pinned Telegram admission and callback routing in `deploy/native_images.py`. Pass only original trusted text/transcription to deterministic commands. Keep notes first. Verify owner again before rendering private output.
- [ ] Persist one prompt nonce per exact account generation after Telegram returns its message ID. Consume under lock, recheck current owner, active profiles and inventory, call only a generation-aware adapter. Reconcile uncertainty by reading inventory. Test cancellation, single use, stale prompts, new authorization, restart and unknown outcomes.
- [ ] Run `bun test plugins/pantheon-dialogue`, `bash bin/install-pantheon-helpers.test.sh`, pinned replay and `bin/check-fixtures`. Apply the [release gate](2026-12-20-team-vision.md#operator-gate-for-each-stage) before live changes.
