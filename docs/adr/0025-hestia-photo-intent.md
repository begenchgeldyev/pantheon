# Let Hestia interpret photo requests in context

Amend [ADR 0022](0022-hestia-public-photos.md). A second check of the
participant's wording rejected valid tool calls, including a request to
retry photos of three dishes already discussed. Short replies can refer
to photos without naming them again.

Hestia decides when to call Commons. This applies to public names, a
catalogue key and a list of keys. A mistaken call can now cause an
unwanted public search even if the participant declined photos. The model
receives instructions to respect refusals. The gateway still checks the
lookup arguments, selected menu items, current access and destination.
Generation still requires a direct request.

Use phrase matching for automatic recovery when Hestia skips the tool.
A missing match must never prevent an otherwise valid Commons call.
