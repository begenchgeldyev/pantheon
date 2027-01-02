# Hestia: one forum, one release

**Hold activation.** The [specification](superpowers/specs/2026-12-26-hestia-design.md)
and [gateway boundary](adr/0012-shared-agent-boundary.md), as amended for
[public research](adr/0013-hestia-public-research.md) and
[scheduled checks](adr/0015-scheduled-public-research.md), require one reviewed
switch and separate owner authorization. An offline pass is evidence about the
code, not about a Telegram account, a provider subscription or delivery.

## Telegram text replies

Hestia converts ordinary reply text into visible text and Telegram entities.
Headings use bold. Lists, task boxes, rules and tables use readable text.
Emphasis, strikethrough, spoilers, quotes and code use native formatting.
For a quote containing a web link, keep the clickable link and omit the
incompatible quote style. Only HTTP(S) links without credentials become
clickable entities. Image syntax creates a link without fetching media.
HTML stays literal. Jobs and confirmation questions keep their original text.

The passive installer ships the unmodified `lib/marked.esm.js` and `LICENSE`
from [marked 18.4.5](https://www.npmjs.com/package/marked/v/18.4.5) as
`marked.esm.js` and `marked.LICENSE`. This keeps fixture runs and plugin
installation offline. To update, unpack the pinned npm tarball without
running scripts, replace both files, and run the outbound and installer
fixtures. The current tarball SHA-256 is
`7db5d969e99905b55ca9e87144889738676cfc248e83b59423978bcb0713c0ee`.

## Image replies

When a participant asks for photos, use `photo` with
`{names:["Copacabana Beach","Sugarloaf Mountain"]}` for public subjects.
No catalogue entry or extra confirmation is needed. Supply 1–10 distinct
short public names, in order, without commentary, participant names, links
or other arguments. Each name goes to Wikimedia Commons for one example.
Hestia sends the matches in one photo or album and identifies missing
subjects. If the model skips the call on a short follow-up, the plugin
can recover clearly marked place names from the previous answer in the
same topic. See [ADR 0022](adr/0022-hestia-public-photos.md).

Hestia interprets the conversation, including short replies such as
«Ещё разок». The gateway accepts valid Commons calls regardless of how
the participant phrased the message. See [ADR 0025](adr/0025-hestia-photo-intent.md).

Respect «Фото не нужны». Do not call the tool to discuss storage or
editing of existing photos. Hestia follows these instructions when choosing
tools. The gateway also avoids automatic lookups in those cases when
the tool is skipped. Never search for participant names, including
inflected forms.

For requests such as «Дай варианты с фотографиями», keep the recipes
in the final answer, even if a photo lookup fails. Use short, recognizable
dish names for the lookup. If the tool is skipped, only numbered bold
headings from the current answer are considered and the same name checks
apply. A rejected call does not trigger a new lookup from headings.
The gateway removes links while preserving instructions, splits long
answers into Telegram messages and submits the text before the album.
If an upload goes unconfirmed, it does not retry the album automatically.

An explicit follow-up such as «Попробуй фотографии заново» requests the
photos again. If the tool is skipped, the gateway can recover numbered
bold headings from the last combined request in this topic, even after
consecutive retries. Any intervening unrelated request ends that context.
The gateway validates the headings again and ignores past tool arguments.

A named lookup that yields no JPEG can use a Commons category or a
known example from Commons file metadata. The caption describes the
example, which may have a different filling or garnish.

For a catalogue entry or a built-in dish, `photo` also takes
`{subject:"fried_rice"}` for a public example, or adds `count:2` or `count:3`
for an album. The subject must name a reviewed `terms` key or a built-in
[dish](../deploy/image-reply.mjs). Use `names` for dishes outside the catalogue. If the meal is ambiguous, ask which one. Tool success confirms
preparation only.

After a list of dishes, resolve «Дай фотографии» from the current topic.
Use `photo` with `{subjects:["shrimp_pasta","chicken_teriyaki","shawarma"]}`
for «паста с креветками», «курица терияки с рисом» and «домашняя шаурма».
`subjects` accepts 1–6 distinct reviewed keys and no other arguments.

- For 4–6 dishes, skip lookup and number the original choices. Ask for 1–3
  by number or name. Resolve «2 и 5» against that list in the same topic.
  For longer lists of catalogue dishes, ask a specific question using
  names from the list.
- For 1–3 dishes, look up one Wikimedia Commons example per dish. Reply
  in the original topic with one Telegram photo or an album for multiple
  matches. Caption each example with the dish name and original file page
  link. Name any missing dishes or briefly say if none were found.

Never substitute generated images or search URLs. Omit link lists from
both the reply text and any appended sources.

Allow HTTPS to `commons.wikimedia.org`, `thumb.wikimedia.org` and `upload.wikimedia.org` for public
examples. No search key is needed. The optional `generate:true` path needs
`PANTHEON_IMAGE_API_KEY` in the gateway's private environment and access to
`api.openai.com` for `gpt-image-1`. It takes one explicit drawing request
in the current original text or caption, for example «Нарисуй рис с яйцом».
Only the selected public label goes into the prompt. No key or no result
means a text response. Never put credentials into `terms` or a template.

Other agents use `image_reply` with a short public subject instead of a key.
Keep the existing tools policy: the staged gateway requires a native messaging
or hand-off tool and a bound Telegram turn. Include `image_reply` in any
explicit run grant that narrows the available tool names. See
[ADR 0017](adr/0017-telegram-image-replies.md).

## Private inventory

Use the existing bot, account and Telegram consumer. Independently identify the
new forum by its numeric ID. Verify two distinct human IDs and the bot, a total
of three members, bot visibility of ordinary unmentioned messages and membership
updates, and send permissions in General and another topic. The current roster
probe expects administrator status for the bot; have the owner decide on that
permission. Do not reuse the existing Zeus group or expand DM access.

On a private **offline copy** call `deploy.hestia.prepare(config, policy)` with
`account`, `forum`, `owner`, `other`, `bot` (canonical string IDs), absolute
`workspace` ending in `workspace-hestia`, separate `agentDir` and `evidence`.
Evidence repeats account, forum, bot and `pair: [owner, other]`, plus `count: 3`,
`isForum`, `unmentioned`, `canSend`, `canObserve` all true. Supply facts from the
independent checks. Compare the candidate diff: one agent, one exact binding,
one local group rule. Confirm the original Zeus DM, existing group mention and
tool policy, and denied other DM. Validate the fully assembled candidate with the
staged CLI. Only after approval, render a new persona by hand from
`shared-agent-template/hestia/`; never overlay a restored or live workspace.

Stage to new paths on an isolated host, using the reviewed checkout:

```bash
bin/install-pantheon-helpers hestia "$stage/hestia"
bin/install-pantheon-helpers hermes-calendar "$stage/hermes-calendar"
bin/install-pantheon-helpers hestia-plugin "$stage/hestia-plugin"
bin/install-pantheon-helpers hestia-service "$stage/hestia-service" "$stage/system-units"
```

The final helper roots are `$HOME/hestia` and `$HOME/hermes-calendar` for the
gateway service user. Keep all packages outside workspaces, protected from
plugin or model modification. Register the absolute plugin directory under
`plugins.load.paths`, include `pantheon-hestia` in the allowlist and enable its
entry with `hooks.allowConversationAccess: true` only in the reviewed release
candidate. Preserve the existing dialogue plugin and owner-only
`commands.ownerAllowFrom` entry `telegram:<owner>`. Do not enable plugins for
the first recovery boot. The scheduler lives in the gateway service; a separate
cron job or second consumer would be incorrect.

Check the effective Zeus group and DM tool inventory. Rehearse permitted
reads, edits and writes under the agent's own resolved workspace and private
memory lookup. The guard rejects file aliases, extra memory roots, custom
indexes and requests for other corpora. Resolve any incompatible tools or
index configuration before cutover.

Before first startup create separate empty `0700` directories under
`$HOME/.local/state/pantheon/` named `hestia` and `hermes-calendar`. For a
restore, use the matching restored stores instead. Startup prepares the empty
schemas and binds the calendar ID locally before the first booking. A changed
ID blocks setup. This step does not contact Google or prove token validity.

Private directories must be real, mode `0700`. Use single-link regular files,
mode `0600`, owned by the service user. Keep credentials outside Git, tool
inputs, prompts, logs and recovery manifests. Under `$HOME/.config/pantheon`:

| File | Required private inputs |
| --- | --- |
| `hestia.json` | `account`, `forum`, `pair` (owner first), `bot`, `topics` (General keyed `general`, numeric strings otherwise), `terms` (vetted public search key → phrase, no personal data), `watchRules` (below). |
| `hestia-places.json` | Optional verified public landmarks with coordinates and aliases. Use mode 0600. See [walking and driving](#walking-and-driving). |
| `hestia.providers` | `telegram` (same bot token), `service` (fixed HTTPS origin), `token` (service bearer), `voice` (verified distinct female voice ID). |
| `hestia.key` | Independent, randomly generated 32-byte helper key encoded as 64 lowercase hex characters. |
| `hermes-calendar.id`, `hermes-calendar.token` | Fixed explicit Google Calendar ID, not `primary`, and `google-mcp:normal` for [Hermes-only renewal](dialogue.md#shared-calendar-endpoint-passive) or an externally rotated bearer. Test rotation before activation. |
| Profile file and sibling `connections.json` | Explicit absolute `PANTHEON_PROFILE_FILE`. Preserve personal profiles. Set `shared` with `mode: individual`, validated `primary`, ordered `reserves`, `paused` and `calendarEnabled`. Match store controls. Check every route's generation, tools, images, reasoning and Responses support. |

Provide Python 3.12 with Pillow and IANA tzdata, working nested offline `bwrap`,
Poppler tools (`pdfinfo`, `pdftotext`, `pdftoppm`), `ffmpeg` and `ffprobe` in
the helper PATH `/usr/bin:/bin`. Verify actual sample formats and voice separately.
The passive provider package runs separately as `pantheon-provider`. Stage its
root-controlled executable tree at `/opt/pantheon/hestia-service` and its unit
in the system unit directory. The private directory `/etc/pantheon/provider`
belongs to that non-login account (0700); keep `service.json`, `key.pem` and
`cert.pem` there (0600). Use a new random 32-byte lowercase hex `token` for
the service bearer. Supply `groq` and `yandex` for voice. `catalog` contains
approved series `{criteria,rule}` pairs plus a `source` field in each object.
Omit unverified rules. Leave the legacy `serpapi` and `timepad` credentials
absent. No Telegram token belongs here.
Its HTTPS JSON POST contract under `/v1/` is:

| Endpoint | Input → output |
| --- | --- |
| `capabilities` | `{}` → `historicalRates`, `transcription` true, `observations` including `series` and `voices` containing the configured `id`, `gender: female`, `distinct: true`. |
| `observe` | Series `{criteria,rule}` → a single observation (below), or `{}`. Never send threshold, schedule, original message, lease or identity. |
| `rate` | ISO `currency` and purchase `date` → same pair, positive integer `nominal`, decimal string `amount` in RUB and short `source`. Missing quotes stay pending. |
| `transcribe` / `speech` | Base64 WAV `audio` → `text`; `text` and `voice` → base64 Ogg `audio`. |

For the local adapter set `service` to exactly `https://127.0.0.1:8443`,
`voice` to `jane/good`, and install the issuing CA's public PEM as
`$HOME/.config/pantheon/hestia-service-ca.pem` (0600). Issue the server
certificate for the **IP SAN** `127.0.0.1`. Keep the signing key offline.
Only this client trusts that CA. Rotate the leaf before expiry. To rotate the
CA, stage both public roots in that file, reload the client during a reviewed
window, switch the server key and chain, verify a capabilities call, then
remove the old root and reload. Never disable verification. The local adapter
accepts WAV below the upstream upload limit (24 MiB); at 16 kHz mono PCM16
this can be shorter than the decoder's 900-second maximum.

### Walking and driving

For a [one-time route](adr/0024-hestia-routes.md), use `route` with
`{"from":"Example Villa, Galle","to":"Example Beach, Galle","mode":"walking"}`.
Use `driving` for a car. Use public place names and comma-separated locations
from this topic, or decimal latitude and longitude copied from the current
participant message. Each unresolved name goes to [Photon](https://github.com/komoot/photon#demo-server).
A unique matching name and location are required. The optional local file
`hestia-places.json` is an array of public points, for example
`[{"label":"Example entrance","lat":6.01,"lon":80.25,"aliases":["Example Beach, Galle"]}]`.
Use verified approaches, review aliases for collisions and keep the file
outside the plugin. These example coordinates are synthetic.

The two points and mode go to [FOSSGIS OSRM](https://routing.openstreetmap.de/about.html).
Requests are spaced by at least 1.1 seconds per gateway. Use these public
services only for occasional personal questions. They can log requests and
offer no uptime guarantee. No periodic queries or bulk geocoding. Route replies
end with the OSRM and Google Maps navigation links. Ask Hestia for map help
(«Справка о картах») for the data source and correction link.
Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) ·
[Fix the map](https://www.openstreetmap.org/fixthemap). Car estimates
exclude live traffic. The distance follows the mapped network. Report gaps
over 15 m to the nearest routable point separately and reject gaps over 100 m.

### One-time public questions

For [one-time public research](adr/0023-one-time-search-text.md), use
`search` with `{"query":"Winsi Villa to Unawatuna Beach Sri Lanka walking distance"}`.
Hestia can use public names from earlier messages in the current topic without
catalogue keys or a confirmation step. A query is one line of at most 512
characters. Keep conversation text, participant details, addresses, schedules,
credentials and booking references out of it. Local checks catch common leaks
but cannot guarantee that all text is public. A map link alone does not verify
walking distance.

The structured form accepts `kind`, one to six ordered `subjects` keys and
optional `month` (`YYYY-MM`). Keep these fields separate from free text.
Review `terms` and their combinations for personal data. The one-shot gateway
uses the verified Zeus profile and a fixed, tool-free context. It has no personal
session, history, file access or direct delivery. Only Hestia cites the resulting
HTTPS links in the originating topic. The default reply when verification fails
on an authorized turn is `Не удалось проверить информацию по источникам.` For
flights the reply explains that prices could not be verified and suggests a
carrier or fare search site. These fallbacks never trigger a second lookup.
A revoked turn stays silent.

**Store prices.** For a [basket](adr/0021-store-price-queries.md), use
`shopping.check` with the shop as written in the current request, a recognized
city (Tomsk by default) and up to ten distinct products. Resolve ingredients
and available supplies from the current topic. Keep quantities local in grams,
millilitres or pieces. Preparing a basket creates no expense, order or watch.

When every label is vetted, Hestia can use its canonical spelling immediately.
Otherwise she shows each proposed public query before any shopping lookup.
For example, after a recipe, «Посмотри, можно ли купить в Ярче и сколько выйдет
по сумме» can produce «цена наличие Ярче Томск рис» and one query per other
ingredient. The initiator replies «Ищи цены» directly to that Telegram message.
A bare reply elsewhere cannot approve it. A new message by that participant
in the topic, an access change, a restart or ten minutes invalidates the draft.
Review the labels before approving. Text filters alone cannot recognize every
personal name.

Stage the matching Hestia plugin and Zeus research helper together. Each item
uses a separate isolated lookup within a 90-second basket deadline. Zeus must
cite a passage from an opened page. The plugin checks the shop, city, product,
pack size and rouble price before computing package counts and portion costs.
A listed price alone says nothing about stock. Missing quantities count as
one pack for the basket only. Incompatible units and unverified offers stay
outside the totals. A shop that requires an app, a login or a specific address
may provide no usable public prices. Exercise the full exchange offline with
`bun test plugins/pantheon-hestia/shopping.test.ts`.

**Film recommendations.** For «Подбери что посмотреть завтра вечером», give
several titles with a short reason for each before asking about tastes. On
«Эти не нравятся, давай зарубежное», suggest new titles from abroad. Apply
all current constraints and exclude rejected titles as the dialogue continues
in that topic. One rejection establishes no lasting preference for
either participant. Keep tastes, rejections and conversation history local.
A `film` query accepts one city key and no month. Its catalogue value must
be the local city `Томск` or a city verified by the public dictionary after
«в» or «во» in the current question. Titles and genres stay local even if
they are catalogue entries.

Keep home ideas separate from verified screenings. Report showtimes,
venues, ratings or streaming availability only when the opened pages cited
for this turn support them. A screening needs an explicit date and a start
time in the future as of the participant's message in Asia/Tomsk. Skip
listings with cancellation notices or potentially truncated evidence.
If the lookup fails, keep the ideas and say the listings could not be
verified. For «Только в кинотеатре, после 20:00», include
only verified screenings starting strictly after 20:00 on the requested date.
If none can be confirmed, say so without offering home alternatives or claiming
there are no screenings. In disconnected fixtures, check the final reply and
its original topic at the Telegram sink, the outgoing public query and silence
after revocation.

For [additional public names](adr/0018-one-time-public-names.md), stage the
following public snapshots separately from the repository. Save the Travelpayouts
Russian [countries](https://api.travelpayouts.com/data/ru/countries.json),
[cities](https://api.travelpayouts.com/data/ru/cities.json) and
[airlines](https://api.travelpayouts.com/data/ru/airlines.json) under their
original filenames, and the Simple Icons v14.15.0 [titles](https://raw.githubusercontent.com/simple-icons/simple-icons/14.15.0/_data/simple-icons.json)
as `brands.json`. Run `python3 deploy/public_names.py INPUT_DIR STAGED_PLUGIN/public-names.json`
after passive plugin installation. Keep the generated file with the matching
code bundle, owned and writable only by the operator and readable by the gateway.
The compiler checks input hashes; the plugin checks the exact output hash. A new
snapshot needs review of both pins. Absence means `terms` alone; a mismatched
file blocks initialization. No live download or per-user dictionary lookup.

Only whole names matched in the current text or bound original voice transcript
add keys for this question. The catalogue shown to the model is restricted to
`terms` and up to 16 local matches. The bridge independently resolves keys from
the admitted turn. For ordinary questions with missing keys, use `query`
instead. Clarify ambiguous places when needed. Scheduled checks
and watch creation still use `terms` alone. Public pages cannot establish an
account-specific price or book a flight.

**Alfa Travel.** With the pinned catalogue installed, a complete, explicit
one-way request in one message authorizes one lookup immediately. An explicit
`budget.trip` request in the same message has its own result. The gateway can
finish the lookup if the model stops after recording the trip. A flight search
never records expenses, books tickets or creates a shared watch.

If the origin, destination, departure date with year, adult count, economy
class or baggage choice is missing or ambiguous, ask only for those details.
Keep the [draft](adr/0019-alfa-travel-confirmation.md) in memory for ten
minutes, scoped to the account, forum, topic, initiating participant and
access epoch. Rehearse the following exchange offline.

1. «Найди билеты из Казани через Альфа-Тревел на 18 мая 2027, двое взрослых,
   эконом, без багажа» → Ask only «Куда летим?»
2. «В Сочи» → Summarize the flight and show an eight-digit hexadecimal code.
3. «Нет, на 19 мая» → Keep the explicit year and unchanged details. Show a
   fresh summary and code, for example «Казань → Сочи, Альфа-Тревел, 19 мая
   2027, двое взрослых, эконом, без багажа. Для поиска ответьте
   „Подтверждаю поиск a1b2c3d4“».
4. «Подтверждаю поиск a1b2c3d4» from the initiator → Make one lookup for
   19 May. Verify that no earlier step made an external request.

Use only the initiator's admitted original text. Quotes, forwards, another
participant or topic, and expired, superseded or reused codes cannot authorize
a lookup. «Отмени поиск» clears the draft. Recheck the version before sending
so a correction or cancellation also stops a pending lookup. Neither collection
nor a rejected confirmation can trigger a generic model lookup. Repeat with
parallel topics and verify that each accepts only its own current code.

The public Alfa form link preselects the route, departure, adults and economy
when all four are known. Check baggage in the fare details. The link is a way
to continue manually, not a citation or evidence of availability. The seller
can redirect through Alfa ID. The gateway neither signs in nor follows that
redirect. Quoted prices from other sources are not confirmed Alfa fares.
Rebuild `public-names.json` with this release before staging: the added
«Альфа Травел» spelling changes its digest.

**Trip accounting.** In a topic, `budget.trip {trip:"Шри-Ланка 2027"}` sets
the shared default for new purchases. `context` reports `trip`. Pass a different
trip or `null` on a purchase to override it, or `budget.trip {trip:null}` to
stop grouping. Changes do not relabel old purchases. The label is the forum-wide
grouping key: use distinct labels for separate journeys. `budget.totals` with
that `trip` includes both participants, with category, payer and contribution
subtotals in kopecks. Unconverted purchases remain in `pending` in original minor units.
Price inquiries are not purchases. Recovery checks `topic_trips` when present
and accepts older databases without trip settings.

**Payers and personal contributions.** If a transfer is unclear, ask only
which purchase it covered or whether it must be repaid, whichever is missing.
Only record a gift with `budget.add` or `budget.correct` when the transfer
explicitly covers all or part of that purchase without repayment.
In `gift:{from:"11",amount:"1200"}`, `from` identifies the participant other
than the known payer. The amount is a positive decimal string in the purchase
currency, up to the purchase price. Use the current `ref` and `revision` from
`budget.list` to replace the gift or clear it with `gift:null`. The list shows
`gift` or `null`. Other edits preserve the fixed amount. If a change conflicts
with the gift, ask whether to replace or clear it. Deleting the purchase also
removes its gift.

In `budget.totals`, `payers` shows who paid the seller and `contributions`
credits the gift to the giver and the remainder to the payer. Both views sum
to the same filtered total in kopecks. The `payer` filter selects purchases
by who paid the seller. If Anna and Ivan each pay ₽1,200 for a ticket and
Anna gives Ivan ₽1,200 for his ticket, spending stays at ₽2,400 across two
purchases. Each paid the seller ₽1,200. Anna contributed ₽2,400 and Ivan ₽0.

**Cashback.** Record the price paid after checkout discounts. Match the
purchase, trip and recipient in `budget.list`. Ask if the match or a repeated
report is unclear. Each purchase's `cashback` is keyed by participant ID.
Use `budget.cashback` with its `ref`, current purchase `revision`, `recipient`
and only the fields that changed. Amounts are decimal RUB strings on input
and kopecks on readback. `expected` is the original promise and `received`
is the cumulative amount, even without a promise. Correct either down to
zero. Set `final:true` to close the balance without losing receipts or
`final:false` to reopen it. Use the returned revision for the next edit.
Recheck the list before retrying. Purchase edits retain cashback and deletion
removes it.

`expectedDate` and the latest `receivedDate` take `YYYY-MM-DD` or `null` to
clear. Dates never confirm a credit. Use participant reports only. Never
access the bank or collect banking details. Set reminders only on request.

In `budget.totals`, `cashback.expected` sums outstanding cashback on converted
purchases by purchase date, payer and trip. Category-filtered reports omit
`cashback`. Gross spending, limits and breakdowns stay unchanged. For two
₽1,500 purchases with ₽200 promised to each participant, gross and `net` are
₽3,000, ₽400 is outstanding and `forecast` is ₽2,600. After one reports a
final ₽150 credit, gross stays ₽3,000, `received` is ₽150, `net` is ₽2,850,
₽200 remains outstanding and `forecast` is ₽2,650.

For the first release set `PANTHEON_RESEARCH_PROVIDER=duckduckgo` and leave
`PANTHEON_RESEARCH_KEY` unset. [DuckDuckGo Lite](adr/0016-keyless-zeus-search.md)
receives one public query. Open at most three distinct public HTTPS result URLs
using the pinned `web_fetch` transport and HTML extraction. Search result text
is never evidence. Require opened pages and a tool-free answer from the pinned
Zeus Responses proxy (`CLIPROXY_API_KEY`). Do not enable price rules with this
selector. With `OPENCLAW_PROXY_ACTIVE=1` this lookup is unavailable: a managed
proxy can resolve destinations remotely, preventing local IP checks. TVmaze
series checks and voice providers are independent.

The separate `groq` selector requires a dedicated `PANTHEON_RESEARCH_KEY`
for [public retrieval](adr/0014-hestia-provider-boundary.md). One guarded
POST to `https://api.groq.com/openai/v1/responses` uses `openai/gpt-oss-120b`
with only `browser_search`. Require completed search and page opens. The
provider may run several internal browser calls within that request. Completed
`browser.find` calls are ignored, never used as evidence. Only the
opened URLs, titles and excerpts go to the pinned loopback Zeus Responses
proxy (`CLIPROXY_API_KEY`). No personal web setting is required. With the
selector absent the original fixture requires `tools.web.search.provider`
set to `ollama` with its own key for `https://ollama.com/api/web_search`.
Verify eligibility, cost, privacy, credentials and unchanged owner behavior
before considering a change to global settings. Any other provider needs a
reviewed single-send transport and disconnected replay first. Redirects, retries,
missing evidence and challenge pages cannot select another route.

### Reported busy time and single cancellations

Each participant can tell Hestia «Я занята завтра с 18 до 20», then correct
their own interval with «Освобожусь в 19, а не в 20». «Я тоже занят» uses
only the immediately preceding matching context in the same topic. When
several intervals could match, give the date and range. Hestia checks the
owner’s calendar, shared events and reported busy time together. The optional
private setting `participantNames` supplies two distinct names in `pair` order.
Only the owner’s calendar is connected. Reports create no events or reminders.

The owner can explicitly request «Удали встречу завтра в 19:00» in the
shared chat. This permits **immediate deletion** of one matching occurrence,
including a private event. Use a fresh standalone message or a verified voice
transcript. Provide the end time if the start alone is ambiguous. Hermes
checks the target twice, applies the matching ETag and reads the result back.
An uncertain result permits readback only. No series master or private event
title is returned to the chat. The ordinary shared cancellation flow still
requires confirmation. Keep both stores together for recovery, including
`reported_busy`, pending removals and their receipts.

### Scheduled observations

`watchRules` is a private array of `{criteria,rule}` for TVmaze and
`{criteria,rule,offer}` for scheduled Zeus research. Require exactly one match,
including order and month. Review the public comparison keys and explicit unit
with the participants. Example using synthetic data:

```json
{"criteria":{"kind":"hotel","subjects":["sample"],"month":"2027-01"},
 "rule":{"subject":"sample","unit":"night","currency":"RUB","party":2,
         "terms":"standard-refundable","host":"example.org","maxAge":3600},
 "offer":{"url":"https://example.org/rooms/standard",
          "layout":"{subject} | {terms} | {party} чел. | {unit} | Итого {price} ₽ | Доступно мест: {stock} | Обновлено {updated}"}}
```

For prices, `subject` and `terms` must resolve to distinct vetted public phrases
in `terms`. The subject must include every selected phrase and optional ISO month
(e.g. `sample` → `Отель Пример 2027-01-15`, `standard-refundable` → `Стандарт с возвратом`).
Include exact public dates, property, route or performance and specific conditions.
Review the seller's page: one self-contained paragraph (≤800 characters) at the
exact HTTPS URL must match the literal layout with all seven fields once. Join
wrapped lines with one space, never across empty lines. Verify the currency,
all-in party total, stock in people and UTC seller update time (`YYYY-MM-DDTHH:mm:ssZ`);
never substitute retrieval time. Units expand to `за перелёт`, `за билеты`,
`за ночь` or `за всё проживание`. No snippets, ranges, per-person rates, zero
placeholders or dynamic pages without proof. Only for concert tickets, a
`{price} ₽` field can also match `0 ₽ (вход бесплатный)` in the same paragraph
(likewise for `руб.` and `RUB` in the reviewed layout). A bare zero, a separate
note or a conditional discount cannot establish free entry. A change to the URL, layout or
query requires a new watch. At startup, compare each active price watch with
the unique current catalogue rule, including the seller digest. Retire changed
or removed watches and their pending alerts before starting the scheduler.
Regroup unaffected alerts under a fresh job if a batch lost a member. Restoring
an old catalogue does not resume a retired watch. Do not copy this synthetic
layout to an unverified site.

Each price poll gets its own 30-second lookup under a current lease. Only the
public phrases, month if specified, comparison unit, party size, RUB and approved
seller hostname enter the search. Only the matching opened block goes to the
pinned Zeus model. Its cited number must match the independent parser. Failed
checks back off without calling another service. A comparable report stays
under lease until the gateway rechecks the live binding and research authority.
Before committing the observation and alert together, the helper waits up to
one second inside its transaction for the gateway's final confirmation. Denial,
timeout or disconnect rolls back the write. Price batches carry an opaque digest
of the pinned profile, route and credentials. Check it, the binding and admission
hook again at transport, including queued work after a restart. Keep prices out
of ordinary reminder lists and pause digests; resume with fresh checks. This
requires the `authority` column in `reminders`; reject earlier rehearsal stores.
Changing cadence retires batches from the previous revision. The scheduler takes one due
watch per 15-second tick, without waiting on research for the next reminder tick.
Flight, concert and hotel prices are whole RUB for `party` people; units are
`flight`, `ticket`, `night` or `stay`. A nightly minimum cannot price a stay.
For `episode`, use `currency:null`, `party:0`, `threshold:null` and an increasing
released episode ordinal. Both routes must verify identity, conditions and
availability and return `{rule,url,asOf,available:true,value,proof}`. Use
`proof:"price"` for positive prices, `"free"` only for confirmed free entry to
a concert, `"released"` with `releasedAt <= asOf` only for an actual release.
Use integer UTC seconds, a public HTTPS URL on the exact host (≤240 characters)
and `0 <= now - asOf < maxAge`. Incomparable or unavailable data back off and
preserve the baseline. Price alerts expire by source freshness. A one-shot watch
may refresh an expired, unsubmitted alert on its next poll. It stops atomically
at submission, even if the transport result is unknown. Test each outage independently.

| Source | Catalogue restrictions for the local service |
| --- | --- |
| TVmaze | `show` (numeric ID), `www.tvmaze.com`, `regular`, no month. Check aired regular episodes in season order; missing numbers suspend the sample. |

Use only public catalogue dates, never dates derived from private itineraries.
Verify provider semantics, party totals, evidence URLs and quotas for each
catalogue entry before enabling it. One flight every six hours and one hotel
daily can trigger 155 Groq lookups and as many Zeus calls per 31 days.

Check behavior, not just the capability advertisement. Test authorized calendar
availability, conditional move/cancel, readback after a lost response, calendar
revocation and fresh confirmation. Confirm the proxy route for `gpt-6.3-astra`
and each reserve. Only a verified HTTP 429 (5 min), 502 or 504 (30 s) selects a
reserve for a subsequent turn; there is no retry of the failing turn. Cooldowns
are process-local. Inspect status and issue `Пауза Гестии`, `Возобнови Гестию`,
`Отключи календарь Гестии` or `Включи календарь Гестии` only through the owner's
Zeus DM. A roster change independently pauses the forum. A failed membership
probe retains the last confirmed state, so check the roster again on recovery.

## Capture and rollback

Follow the [offline capture procedure](openclaw-recovery.md#2-prepare-a-consistent-recovery-capture).
Use one verified point in time for **all** writers, including helper processes.
Retain the previous compatible bundle and its matched private policy inventory.
Inside `capture/state/` preserve the native scheduler, sessions including
`agents/hestia/agent/openclaw-agent.sqlite`, `workspace-hestia/` and:

| Capture path | Source under `$HOME/.local/state/pantheon/` |
| --- | --- |
| `pantheon/hestia/hestia.sqlite` | `hestia/hestia.sqlite` — grants, facts, jobs, purchases, watches, pending requests and receipts. |
| `pantheon/hermes-calendar/hestia.sqlite` | `hermes-calendar/hestia.sqlite` — fixed calendar, provider mapping, in-flight writes and receipts. |

Keep the two parent directories separate (`0700`), databases and WAL/journal
sidecars `0600`. Include the matching credential-free profile, route generations,
permissions, roster, topic and catalogue inventories privately. Restore secrets
separately. Verify the source inventory against the capture before sealing. A
pre-Hestia capture or one missing both the agent and all its indicators cannot
establish shared recovery. Verify the encrypted restore in a fresh directory.
Never use the capture as a running state directory. Map the two restored trees
back to their separate private roots on an offline copy, outside all workspaces.
Run the verifier from a complete checkout including `bin/pantheon_ops`: it
reuses the command validator and receipt keys to check incomplete operations.
Each store maintains `recovery_records` in the same transaction as its domain
writes. The verifier compares row fingerprints in both directions, including
manual reminders, batches, permissions, memory dependencies, purchases, watches
and private mappings. Cancellation, expiry and forgetting retire the affected
records without retaining another copy of their contents. A mismatch blocks
sealing; never regenerate the index from a suspect database. This detects
missing or altered rows, not a simultaneous rollback of data and index. Check
the capture against the independent source inventory and latest permissions.
For example, a pending move must retain the original event fence and the
matching provider mapping until the private write is reconciled. A newer
Hermes revision requires the corresponding pending request and success receipt.
Each submitted calendar receipt retains the shared reference independently
of the command. Even before Hermes sees a creation, a missing or misbound
request blocks sealing. An unresolved fence requires a matching request; an
external conflict remains fenced with matching final receipts on both sides.
For each event the verifier derives the required reminder times from its last
scheduling time and rules. Only a recorded expiry cleanup retires a due row;
verification long after capture cannot excuse missing work. The verifier also
checks batch submission evidence. Use the same tzdata as the scheduler.
When background readback confirms an uncertain calendar change, its source
topic gets a separate queued notice with local time and zone. It expires after
24 hours. Revoked access blocks dispatch; a new revision supersedes the notice.

1. Before rollback, pause through Zeus and independently fence forum ingress,
   outgoing transports and scheduler. Drain writers and capture current state.
2. With the consumer stopped, switch the matched bundle, plugins, routes and
   controls together. Preserve the latest receipts, pending work and revocations.
   Restore the matching public catalogue, private rules, provider credentials and
   both stores together with the reviewed bundle. Reject pre-release watch tables
   without `rule` and `observation`; never invent a baseline from old search hits.
   Never start an older worker against an incompatible schema. A pre-Hestia
   rollback removes the forum route together with the agent and keeps its state
   sealed; verify the forum cannot fall through to a personal agent.
3. Check `forum_access` against the newest owner permissions, including changes
   made after the backup. Resolve mismatches while fenced, using the stricter
   state. Keep uncertain calendar writes fenced until authoritative readback;
   never undo a confirmed event or repeat a submitted Telegram part. Inspect
   stranded claims manually. Restore alone never runs a job.
4. Recheck both personal routes, membership, destinations, credentials and
   dependencies before a separately authorized resume. Review any catch-up
   digest. Keep the old consumer fenced. Observe both participants and topics
   with the owner after cutover, distinguishing Telegram acceptance from delivery.

## Disconnected rehearsal and release decision

Use the [disposable namespace and package mounts](hestia-runtime.md#reproduce-offline)
with a verified Node 24.24.0 archive, OpenClaw 2026.12.20, CLIProxyAPI 8.1.23,
the media dependencies above, `restic`, Bun and the normal fixture prerequisites.
Run the staged suites there, then the following with a fresh writable temporary
directory. Set `PANTHEON_FIXTURE_PACKAGE` to the **patched disposable package**
for the native path; the combined research case requires it.

```bash
node --experimental-transform-types --test tests/hestia-flow.mjs
python3 -m unittest discover -s tests -p 'hestia_recovery_test.py'
bash bin/check-fixtures
git diff --check
```

The flow uses the installed helpers, synthetic forum updates and a local Google
transport substitute. The native case exercises OpenClaw subagent dispatch,
loss of gateway binding, preflight, the registered tool, policy wrapper and end
hook. It substitutes the Hestia turn facade and model execution. Zeus uses the
native search provider with synthetic DNS/HTTP, a loopback Responses server and
synthetic profiles. The observation service and Telegram sink are inert. Recovery includes a
local encrypted restic round trip; a skipped restic case is not a pass.
Rehearse rollback privately against the exact retained bundle and off-host
snapshot before switching.

Historical pre-amendment disconnected run (Node 24.24.0, OpenClaw 2026.12.20, CLIProxyAPI
8.1.23): both rehearsal configurations validated, 71 staged tests passed
including 15 forum flows, the isolated proxy authority check passed, and the
patched image suites passed 62 regression and 12 safety cases. All 12 fixture
lanes passed, including 21 recovery tests with the encrypted restore enabled.
The recorded run used synthetic identities, temporary homes and no external
network. Repeat it against the release candidate after any relevant change.

The disconnected research rehearsal on the same pinned versions passed both
configurations, 59 native integration cases and 20 forum flows, the proxy
authority check, 62 regression and 12 safety cases, and all 12 fixture lanes.
The 22 recovery cases included encrypted restore. A negative control replacing
the restricted lookup with success after binding loss failed as expected.

| Spec | Candidate / offline evidence | Independent external evidence and remaining gate |
| --- | --- | --- |
| §1 Routing | `deploy/hestia.py`, `hestia_config_test.py`, `hestia-runtime.mjs`: General, future topics and original routes | Existing bot and old group previously observed; new numeric forum, pair, bot membership, unmentioned updates and actual topic permissions unverified. |
| §2 Privacy | OpenClaw guard, `hestia-flow.mjs`, `household-flow.mjs`: stale grants, both directions, denied administration, turn-bound evidence | Confirm membership visibility, effective permissions and private paths. Exercise an authorized synthetic restricted Zeus question concurrently with an unrelated owner DM; independently verify isolation, excerpts and links. |
| §3 Conversation | Persona source, `context.test.ts`, memory tests, shared lookup, isolated topic sessions | Review manually rendered persona, topic names and real model behavior with authorized synthetic prompts. |
| §4 Calendar | Hermes Google v3 adapter, `hestia_calendar_test.py`, delayed confirmation and conditional move/readback | Verify separate identity, token renewal, fixed calendar, busy projection, ETags, cancellation readback and time zones. |
| §5 Reminders | `hestia_jobs_test.py`, pause/digest, restart between move and reminder | Verify single active timer, correct destinations and actual send permissions. |
| §6 Media | `hestia_media_test.py`, `bridge.test.ts`, staged projection and multipart voice | Verify sandbox, native codecs, sample quality, transcription and distinct female voice. |
| §7 Research | `research.test.ts`, `hestia_watches_test.py`, `hestia-flow.mjs`: disjoint routes, freshness and timeout receipts | Check the catalogue, actual provider terms and quotas, timestamp, availability, party, currency, unit and source links with fresh authorized samples for flight, ticket, hotel and a released episode. |
| §8 Budget | `hestia_budget_test.py`, cross-topic purchase query; historical and manual rates | Verify dated quote coverage and real receipt recognition with non-sensitive samples. |
| §9 Models | CLIProxyAPI 8.1.23, `agent-profiles.mjs`, loopback Responses and dialogue controls | Confirm authorized Astra and reserve generations, capabilities, quota behavior and owner control path. |
| §10 Operations | Node 24.24.0, `hestia_recovery_test.py`, two stores, rejected drift and no replay | Retain exact build and matching inventory; verify off-host backup, restore, rollback, final reviews and explicit operator approval. |

**Decision: blocked until every row has independent evidence.** Do not enable a
subset of capabilities, promote the bot or make a trial send to fill a gap.
