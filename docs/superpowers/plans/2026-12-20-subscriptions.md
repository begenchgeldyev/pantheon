# Subscription state and reporting

Implement [stage II](../specs/2026-12-20-vision-profiles-design.md#ii-profiles-and-a-configurable-limits-report) after the [profile reader](2026-12-20-team-vision.md).

- [ ] In `plugins/pantheon-dialogue/controls.test.ts` exercise two connections offering Astra, identity collisions, partial quota, restart and failed verification. Run `bun test plugins/pantheon-dialogue` before and after each change.
- [ ] In `controls.ts` use a private local inventory and one versioned profile file. Keep preferences by stable ID, distinguish ignored, hidden and discontinued. Report usage, catalog verification and missing quota without echoing helper diagnostics. Read limits only on demand.
- [ ] Serialize changes. Resolve names to one exact generation, check tools, images and effort, validate provider binding before publishing one complete revision. Check the effective published revision, restore on failure. Exercise concurrent actions and stale generations.
- [ ] Wire the [trusted owner boundary](2026-12-20-owner-controls.md), passive installer and operations guide. Verify `bin/check-fixtures` and the isolated pinned runtime before activation.
