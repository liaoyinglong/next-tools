# CLI 工具

一个基于 CAC 的命令行工具，主要用于 API 代码生成和配置管理。

## 功能特性

- 从 Swagger/OpenAPI 规范生成 API 请求代码
- 自动生成 TypeScript 类型定义
- 支持配置文件初始化
- 交互式命令选择界面

## 安装与使用

```bash
npm install @dune2/cli
```

## 支持的命令

```shell
Commands:
  generateApi  生成 API 文件
  init         初始化配置文件
  interactive  交互式操作
```

### 主要命令详解

#### `dune generateApi`

从 Swagger/OpenAPI 规范生成 API 请求代码，包括：

- 自动生成 TypeScript 类型定义
- 生成基于 `@dune2/tools/rq` `RequestBuilder` 的请求构造器（按默认规则自动处理参数，非默认位置或混合参数时生成 `toRequest`）
- 按需生成顶层 `ReqEnums` / `ResEnums` 常量（`enableEnums`）、字符串枚举全大写转换（`uppercaseEnums`）与 `number | string` 兼容（`compatibleNumberString`）
- 支持响应 schema 转换与 `oneOf` / `anyOf` 分支解包
- 默认使用 `oxfmt` 自动格式化生成代码（可通过 `codeFormatterCmd` 自定义）

#### `dune init`

初始化项目配置文件，创建 `dune.config.ts` 配置文件模板：

```typescript
import { defineConfig } from '@dune2/cli';

export default defineConfig({
  api: [],
});
```

#### `dune interactive` 或 `dune i`

进入交互式命令选择界面，提供友好的命令选择体验。

## 交互式模式

运行 `dune` 或 `dune interactive` 进入交互式选择模式，使用上下键选择要执行的命令，回车键确认执行。

## 配置文件

工具会在项目根目录查找 `dune.config.ts` 配置文件，支持：

- API 配置：Swagger 文档路径、输出目录、响应转换、URL 转换、`enableEnums` / `uppercaseEnums` / `compatibleNumberString`、代码格式化命令等

完整配置说明见 [docs/content/docs/cli.mdx](../../docs/content/docs/cli.mdx)。
