# Implementation notes

## Assumptions

All channels are visible to every user because there is no membership table. The client uses user 1; an unknown positive user ID has no recorded reads. Viewing a channel does not mark messages as read because only read counts were requested. Active means strictly later than the query timestamp. Equal creation timestamps are resolved by message ID. Text remains plain text, including embedded HTML; invalid image data receives a fallback. The database schema and seed are unchanged.

## Decisions changed or rejected while using AI

AI assisted with planning, generating tests, and implementing and refining parts of the application. The initial plan omitted image content from channel summaries; this was changed to return the full latest message to match the wording of the task. Long polling was considered but rejected: inserts happen directly in PostgreSQL, and without a notification producer it would only move polling to the backend. Expiration is independent of HTTP rather than waiting for the next successful response. Review also added request timeouts so one hung request cannot stop `exhaustMap` polling, and capped timer delays because the seed contains messages beyond the browser timer limit. Universal repositories, a state-management library and generated API clients were deliberately avoided. Source code uses no explanatory comments; names and structure carry that responsibility.

## Weakest part

Time synchronization is approximate: it assumes roughly symmetric request latency. Recent low-latency samples are preferred, older requests are ignored, and a newer more accurate response can correct an overestimated clock. A poor initial sample can still expire messages early until a better response arrives. Expired entries are removed from cached lists rather than relying on a clock that can only move forwards. Browsers can suspend timers, and monotonic-clock behavior during OS sleep varies; visibility/page-show handling rechecks cached data and requests fresh server time, but cannot guarantee exact timing while a tab is suspended or offline after sleep. Channel unread counts are refreshed by polling rather than recalculated locally. Full Base64 payloads are resent, there is no pagination or retention, and the SQL should be profiled before scaling. Automated SQL tests use PGlite, not the production network driver; a real PostgreSQL smoke test is still important. This setup intentionally targets a local test task rather than production deployment.
