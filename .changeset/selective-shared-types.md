---
'@dune2/cli': minor
---

Make `extractSharedTypes` selective: count distinct generated API files, retain single-file models locally (once across Req/Res), share cross-file references and their dependencies, and deduplicate equivalent referenced object models and inline request/response roots without losing schema descriptions. Root-only description differences retain documented aliases; differing field-level metadata stays separate. Regenerate API files after upgrade; direct imports of formerly shared, single-file types may need to move to their API namespace.
