---
'@dune2/tools': patch
'@dune2/vite': patch
'@dune2/babel': patch
---

- `@dune2/tools`: 移除 `Numbro` 中未使用的私有方法 `getPrefixSign`，并升级运行时依赖（`js-cookie`、`store2`）。
- `@dune2/vite`: 升级运行时依赖（`@ast-grep/napi`、`magic-string`）并更新文档。
- `@dune2/babel`: 升级运行时依赖（`@babel/types`）。
