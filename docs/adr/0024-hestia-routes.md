# Calculate one-time routes between public places

Use Photon for occasional place lookups and the FOSSGIS OpenStreetMap
routing service for walking and driving. These services work without a
billed account. A public index can miss hotels, and the centre of a beach
can be far from a usable approach. Allow operator-verified pins for public
landmarks and explicit coordinates in the current request. Ask for
clarification when several results match or the name differs.

The geocoder sees each unresolved label. The routing provider receives the
two points and travel mode and may log them. Send no chat or credentials.
As with [one-time research](0023-one-time-search-text.md), local checks
cannot detect every private label. Keep these calls outside scheduled
watches. Require current access before each request and before replying.

Use the selected routing profile's distance and duration. Render the reply
locally with attribution, a correction link and the points for navigation.
A link opened in another map app may produce a different route.
