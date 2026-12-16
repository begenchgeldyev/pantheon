# Native image input for Zeus, Hermes and Seneca

Agreed on 2026-12-16. **Activation remains blocked.** The stock loader fails
attachment isolation. The staged runtime patch is described in
[ADR 0009](../../adr/0009-native-image-input.md). Staging does not enable vision.

The owner can ask Zeus about a Telegram photo or ask Hermes or Seneca to
act on it. Each agent should see the image in its own model request. Keep
the [existing routing](../../adr/0002-zeus-as-sole-entry.md), model order
and file permissions. This flow needs no separate recognition service,
`agents.defaults.imageModel` setting or explicit `view_image` call.

## What happened

The gateway saved the JPEG. Zeus received the attachment metadata and
passed the path of his staged copy to Hermes. Both initial `prompt.submitted`
events recorded `imagesCount: 0`. Hermes opened the JPEG with `read`, which
omitted the pixels because the active model declared only text input. A
later `view_image` attempt reported `No image model is configured`. Neither
attempt gave the model a chance to read the handwriting.

The primary GPT entry and its priority alias both declared `input: ["text"]`.
The installed proxy's bundled catalog lists image input for the underlying
model. The custom Anthropic fallback omitted `input`, which defaults to text
in the pinned OpenClaw registry. A catalog entry alone cannot establish
whether the upstream service accepts the image.

## What the stock checks established

The installed versions matched the [release pins](../../../deploy/releases.json)
for OpenClaw 2026.10.10 and CLIProxyAPI 8.1.23. In a network-disabled
container with disposable state, we used a synthetic JPEG and verified that
the OpenClaw loader and request converters matched the installed files.
With image input enabled, the source of the reference mattered.

| Input to the turn | Native images loaded |
| --- | --- |
| Zeus receives the original attachment metadata | 1 |
| Hermes or Seneca receives a path inside Zeus's workspace | 0 |
| Either receives only a `media://inbound/…` URI in text | 0 |
| Either receives `File: ~/.openclaw/media/inbound/example.jpg` for the stored file | 1 |

The `sessions_send` message carries text. The native loader recognizes a
local image path in that text. It treats files in the managed inbound store
separately from ordinary workspace files, including for Seneca with
`fs.workspaceOnly`. That tool policy is not a native loader isolation
guarantee. Hermes's ability to use `read` on Zeus's copy does not imply
that the native loader will attach it.

With the corresponding direct or stored-file input, the OpenAI Responses
and Anthropic Messages converters produced one image block for each
image-enabled case and zero for each text-only case. These 18 checks covered
three agents, three model entries and both input declarations. No request
was sent to a provider. The [OpenClaw media guide](https://docs.openclaw.ai/nodes/media-understanding)
describes native image handling.

### Repeatable offline checks

Run the [wrapper](../../../tests/check-native-image-input) from the repository
root. Stock and `--patched` runs use the same trusted pristine local container
image ID; `--patched` extracts just the pinned chunks and package metadata,
applies the staging patch and mounts the resulting files read-only.
To override the default ID, append `--image sha256:<local-image-id>` for a trusted
local image with the pristine upstream package, not an already patched build.
The wrapper does not pull images, use the network or mount live state. On
OpenClaw 2026.10.10:

| Variant | Regression | Safety |
| --- | --- | --- |
| Stock | `./tests/check-native-image-input regression` — 14/14 passed | `./tests/check-native-image-input safety` — 0/12 passed |
| Patched | `./tests/check-native-image-input regression --patched` — 60/60 passed | `./tests/check-native-image-input safety --patched` — 12/12 passed |

On stock, the loader included an unrelated synthetic PNG named only in text,
both on direct input and simulated hand-offs, even without an attachment.
The checks compare image bytes, not just counts. This establishes loader
behavior, not a live disclosure. The stock safety suite remains red.

In patched checks, the [RPC fixture](../../../tests/native-image-rpc.mjs)
runs the real `sessions_send` tool's `execute` and captures the `agent` RPC at
a stub Gateway. It normalizes and parses RPC attachments, then checks the
native loader and both request converters with synthetic input. The fixtures
also exercise raw caption projection, a text-only retry after a vision attempt,
the restart checkpoint selector and a partial album write. They do not restart
a Gateway, contact Telegram or remote
providers, use live sessions or run a full agent loop.

## Runtime requirements

The staged runtime binds validated photos to Zeus's current Telegram owner turn,
preserving their order and keeping the exact caption, or its absence, separate.
An authorized `sessions_send` from that turn to `agent:main:main` or
`agent:seneca:main`, with `timeoutSeconds: 0`, forwards the pixels as structured
attachments on the existing `agent` RPC. Neither prompt text nor model-selected
paths or IDs supply images. Existing
[non-image hand-offs](../../../README.md#hand-off-protocol) are unchanged.
On photo turns the runtime constructs the outgoing message from the original
captions and non-image references, not from the model's `message` argument.
If there is no caption and the owner's intent is unclear, ask what they want.
Do not send a blank tool message or invent a caption.

## Acceptance and rollout

**Activation gate:** Confirm that all three agents and their fallback routes use
the built-in OpenClaw runtime. CLI and plugin runtimes bypass the built-in
attempt guard; do not activate this patch for those routes.

Run the patched regression and safety checks and rehearse
the full agent flow separately with synthetic fixtures and Telegram and calendar
actions stubbed. Check direct turns to Zeus and hand-offs to both specialists,
including multiline and absent captions, two-image order, unauthorized routes,
and paths to extra loadable images in captions and text-only messages. Check
caption preservation, image bytes and order in receiving requests, and answers
against the fixtures. Text-only input must attach nothing. Stripping or
rewriting the caption is not a pass.

Include missing, expired or ambiguous images, a partially loaded pair, an
interrupted hand-off resumed without its photos, and a text-only fallback
with a valid JPEG. Verify agents ask for needed information
in text when the task cannot proceed, without guessing or writing a calendar
entry or reminder. Never claim an event was created on the strength of a hand-off.

Separately, outside tests and CI, manually verify each route's native API
using an isolated proxy with test credentials and a synthetic image with a
fresh code only in its pixels, a neutral filename and no metadata. Verify
the primary, priority alias and Anthropic fallback individually. Only
verified routes qualify for `input: ["text", "image"]` on the matching
`models.providers.<provider>.models[]` entry by ID; leave unsupported routes
text-only and report the gap. Validate the candidate settings for all three
agents. Preserve model order, file permissions, other fields, text and voice
handling, routing and direct replies. Leave the audio-only `tools.media.models`
entry unchanged; do not replace the image with an automatic description.

Even passing those checks does not authorize activation. Require a separate
rollout approval and follow the [persona policy](../../adr/0006-personas-are-templates.md).
Reconcile Hermes's private instructions separately; Hermes has no repository
template. Record prior settings and instructions privately and verify effective
settings after reload. For runtime rollback, restore the previous whole reviewed
bundle or image and its matching settings and instructions. Do not replay the
original request or clear sessions.
