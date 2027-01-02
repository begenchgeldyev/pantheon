# Allow free text for one-time public research

Amend [ADR 0018](0018-one-time-public-names.md) and the ordinary search rule
in [ADR 0021](0021-store-price-queries.md). Hestia may compose a short public
query from the current topic without a dictionary match or a confirmation
round. This lets a follow-up refer to a hotel or a beach mentioned earlier.
Only the query goes to the existing isolated research service. The bridge
never appends the conversation, shared facts or participant details.

The catalogue previously guaranteed that the model could only choose reviewed
phrases. We give up that guarantee for one-time questions. Local checks reject
common sensitive patterns and known participant labels, but the model can
still include a private fact in ordinary language. Keep the existing access,
revocation and citation checks. Keep structured criteria for recurring
observations and the dedicated rules for flight confirmations, screening
listings and shopping baskets.
