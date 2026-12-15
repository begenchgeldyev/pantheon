# Separate owner reports from availability monitoring

Accepted on 2026-12-14. Activation is conditional on the [isolation and availability checks](../portfolio.md).

The owner wants real visitor failures reported even during a model outage, and access to private Terminal transcripts in the same Telegram chat. Giving a general agent both capabilities would expose transcripts to its normal history and make alerts depend on the model.

An independent process reads sanitized outcomes and sends fixed notices through the System Agent. Its optional scheduled probe calls the site's model directly. A separate Zeus adapter handles supported Russian report questions using deterministic, typed reads scoped to one owner update. It passes no visitor content to a language model. This limits the questions it understands. Unsupported queries may need a narrower follow-up or a visit to Admin.

Keep the adapter disabled unless the installed gateway can exclude private updates and answers from general sessions, traces, tools, memory and recovery captures.
