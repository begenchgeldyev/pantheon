# Let Hestia look up public photo subjects by name

Amend [ADR 0017](0017-telegram-image-replies.md) for requested photos.
A catalogue alone excludes most places in a travel recommendation. Let
Hestia provide short names directly to the gateway's existing Commons
lookup, also used by Zeus. A separate research turn would introduce an
extra model call and return citations without providing attachment bytes.

This gives the model discretion over public names. Syntax checks and
participant-name filtering reduce accidental disclosure but cannot establish
that every phrase is public. Restrict this path to a photo request in the
current topic. Do not copy whole messages, extend the catalogue, grant an
arbitrary URL fetch, or allow generation through this path. Keep destination
selection, access checks and receipts in the gateway. Other research and
scheduled checks retain their own catalogue rules.
