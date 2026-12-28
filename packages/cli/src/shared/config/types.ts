import type SwaggerParser from '@apidevtools/swagger-parser';
import type { OpenAPIV3 } from 'openapi-types';

export interface ApiConfig {
  /**
   * swagger JSON 的路径  可以是 本地 可以是远程
   */
  swaggerJSONPath: string;
  /**
   * 用在生成代码里快捷连接跳转到 swagger ui
   * 必须携带 urls.primaryName 参数
   * @example http://192.168.104.10:31082/swagger/?urls.primaryName=%E5%90%8E%E5%8F%B0%E7%AE%A1%E7%90%86%E7%9B%B8%E5%85%B3API
   */
  swaggerUiUrl?: string;
  /**
   * 输出的文件夹路径
   * @default "./src/apis"
   */
  output?: string;

  /**
   * 配置`queryClient` 路径，导入的变量必须是命名为`queryClient`
   * @example `import queryClient from '@/utils/request'`
   * @example `import { queryClient } from '@/utils/request'`
   * @example `import { xxClient as queryClient } from '@/utils/request'`
   */
  queryClientImportPath?: string;

  /**
   * 配置`RequestBuilder` 路径，导入的变量必须是命名为`RequestBuilder`
   * @example `import RequestBuilder from '@/utils/RequestBuilder'`
   * @default `import { RequestBuilder } from '@dune2/tools/rq'`
   */
  RequestBuilderImportPath?: string;

  /**
   * 是否启用ts，`true`会生成`.ts`文件，`false`会生成`.js`文件
   * @default true
   */
  enableTs?: boolean;

  /**
   * 是否在文件顶层生成扁平化的枚举常量对象（`${name}ReqEnums` / `${name}ResEnums`，`as const`），
   * 脱离 `namespace` 以支持 tree-shaking。仅在 `enableTs` 为 `true` 且存在枚举时生成。
   * 支持传 `boolean` 同时控制请求与响应，或传 `{ req?: boolean; res?: boolean }` 分别控制。
   * @default false
   */
  enableEnums?:
    | boolean
    | {
        req?: boolean;
        res?: boolean;
      };

  /**
   * 是否将字符串枚举值统一转为全大写（兜底后端 Swagger 枚举大小写不规范的情况）。
   * 会同步作用于生成的 TS 联合类型与 `ReqEnums` / `ResEnums` 常量。
   * 支持传 `boolean` 同时控制请求与响应，或传 `{ req?: boolean; res?: boolean }` 分别控制。
   * @default false
   */
  uppercaseEnums?:
    | boolean
    | {
        req?: boolean;
        res?: boolean;
      };

  /**
   * 是否将 `number` / `integer` 类型兼容为 `number | string`（防大整数精度丢失或表单字符串输入）。
   * 不处理数字枚举（默认按普通枚举或原类型处理）。
   * 支持传 `boolean` 同时控制请求与响应，或传 `{ req?: boolean; res?: boolean }` 分别控制。
   * @default false
   */
  compatibleNumberString?:
    | boolean
    | {
        req?: boolean;
        res?: boolean;
      };

  /**
   * 按实际生成的 API 文件统计 OpenAPI `$ref` 的传递引用。
   * 跨文件复用的模型及其依赖抽到 `shared.ts`；独有模型在自己的 API 文件中只声明一次。
   * 对跨文件的相同对象模型及内联 Req/Res 结构保守去重，保留不同根 description，
   * 字段描述或其他 schema 元数据不同则不合并。
   * 仅在 `enableTs` 为 `true` 时生效。
   * 开启时，影响类型定义的配置（`uppercaseEnums`、`compatibleNumberString`）要求 `req` 与 `res` 保持一致。
   * @default false
   */
  extractSharedTypes?: boolean;

  /**
   * 响应 schema 转换，默认提取 data 字段，没有 data 时保留原 schema。
   * 保留原 schema 时，oneOf / anyOf 的响应分支会分别解析并转换。
   * @default (schema) => schema.properties?.data ?? schema
   */
  responseSchemaTransformer?: (schema: OpenAPIV3.SchemaObject) => any;
  /**
   * 是否启用
   * @internal
   */
  enabled?: boolean;

  /**
   * 生成代码完毕后执行的代码格式化命令
   * 用户可自定义格式化工具及参数
   * @default "oxfmt"
   */
  codeFormatterCmd?: string;
  /**
   * url 转换器，可以是字符串，也可以是函数
   *
   * 字符串会被当成prefix, 会在url前面加上
   *
   * 函数会被当成转换器
   *
   * @tips 不会影响文件名，只会影响生成的代码里的url字段
   */
  urlTransformer?: string | ((url: string) => string);

  /**
   * 配置 dereference 的参数
   */
  dereferenceSwaggerConfig?: SwaggerParser.Options;

  /** Root remote document only. Prefer these headers for credentials that
   * should not be sent to external $ref resolver hosts. */
  remoteFetch?: {
    headers?: Record<string, string>;
    timeout?: number;
    fetch?: typeof globalThis.fetch;
  };
}

export interface Config {
  api?: ApiConfig[];
  /**
   * 默认是 命令运行的目录，一般是项目根目录
   * @internal
   */
  cwd?: string;
}
