---
'@dune2/tools': patch
---

Fix stale StorageHelper writes and synchronize subscriptions for shared keys. Require request inputs when the declared request type has required fields; preserve optional/no-input requests and explicitly disabled queries. Avoid reading custom cache keys as request inputs.
