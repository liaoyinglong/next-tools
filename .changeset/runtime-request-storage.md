---
'@dune2/tools': patch
---

Fix stale StorageHelper writes and synchronize subscriptions for shared keys. Require request inputs when the declared request type has required fields; preserve optional/no-input requests and dependent queries with explicitly controlled enabled flags. Avoid reading custom cache keys as request inputs and preserve subclass request overrides for default queries and mutations.
