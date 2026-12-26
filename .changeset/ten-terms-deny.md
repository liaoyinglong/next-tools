---
'@dune2/cli': minor
---

远程 Swagger/OpenAPI 生成 API 时自动将原始 JSON 保存为输出目录中的 `swagger.json`；存在外部引用时额外保存可离线复现的 `swagger.bundle.json`。生成过程先解析和暂存，下载、解析、接口生成、格式化或快照写入失败时保留或恢复旧产物。本地 Swagger 输入不重复保存，拒绝存在重叠的输出目录。
