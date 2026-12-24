---
'@dune2/cli': minor
---

新增 `extractSharedTypes` 配置项，开启后将接口实际引用的 OpenAPI `$ref` schema（`components.schemas` / `definitions`）及其传递依赖抽离到输出目录的 `shared.ts` 中，各接口文件通过 `import type` 复用以减少重复类型定义；同时在开启时校验 `uppercaseEnums` 与 `compatibleNumberString` 的 `req`/`res` 配置一致性。
