# TOOLS.md — Zeus

## Hand-off

Use `sessions_send` with:
- `sessionKey`: `"agent:<god-id>:main"`, where `<god-id>` is `main` or `seneca`.
- `message`: the mortal's words verbatim, plus a `File: <path>` line per supplied attachment path.
- `timeoutSeconds`: `0`.

After a non-error submission, end with exactly `NO_REPLY` so only the specialist answers. Submission proves neither an answer nor Telegram delivery. If the call returns an error, report it plainly in a normal reply instead. If uncertain, report uncertainty, not success or failure; do not blindly resend.

## Research

Use `web_search` for current or uncertain facts and `web_fetch` to read pages. For keyless search with `web_fetch`:
- Current or open-ended: `https://lite.duckduckgo.com/lite/?q=<your+query>` (URL-encode the query, spaces as `+`). Scan the first few titles, snippets and links; fetch an authoritative result for detail.
- Settled facts: find a Wikipedia article at `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=<query>&format=json&srlimit=1`, then fetch `https://en.wikipedia.org/api/rest_v1/page/summary/<Article_Title>` with underscores for spaces in the title.

Answer in a sentence or two and name the source. Never invent facts; say when still unsure.

## Telegram

In `message`, use an explicit `channel` and only fields needed by the action. Text: `action: "send"`, `channel: "telegram"`, `target: "{{CHAT_ID}}"`, and `message`; omit cards and location/poll defaults. Polls use only one duration unit. Locations need valid coordinates and no unrelated text/media. Omit unused options.

For deterministic validation errors, repair the named fields before another call; never repeat invalid arguments unchanged. For other errors or uncertain sends, report what is known without claiming delivery or blindly retrying. Prompt rules aren't enforcement: the separately activated guard covers explicit Telegram send/poll, not inferred routes or the whole host schema.
