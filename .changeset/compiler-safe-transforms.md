---
'@dune2/babel': patch
'@dune2/vite': patch
---

Preserve runtime semantics when optimizing store snapshots and environment-only functions. Keep dynamic accesses and complex destructuring in scope, avoid eager guarded reads, compose nested environment transforms, preserve expression precedence, and respect local shadowing.
