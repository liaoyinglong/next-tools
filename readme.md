# Next Tools

A monorepo of TypeScript tools for React applications, API generation and compiler optimizations.

**[Online documentation](https://liaoyinglong.github.io/next-tools/)** · [End-to-end demo](./example/cli-api-gen/demo) · [Agent Skill](./skills/dune2-tools)

| Package                          | What it does                                                                         | Version                                                                                         |
| -------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| [@dune2/tools](./packages/tools) | RequestBuilder, TanStack Query, storage, Valtio, React utilities, decimal arithmetic | [![npm](https://img.shields.io/npm/v/@dune2/tools)](https://www.npmjs.com/package/@dune2/tools) |
| [@dune2/cli](./packages/cli)     | Generate typed API modules from Swagger/OpenAPI                                      | [![npm](https://img.shields.io/npm/v/@dune2/cli)](https://www.npmjs.com/package/@dune2/cli)     |
| [@dune2/babel](./packages/babel) | Optimize store snapshot subscriptions                                                | [![npm](https://img.shields.io/npm/v/@dune2/babel)](https://www.npmjs.com/package/@dune2/babel) |
| [@dune2/vite](./packages/vite)   | Compile-time environment-specific function elimination                               | [![npm](https://img.shields.io/npm/v/@dune2/vite)](https://www.npmjs.com/package/@dune2/vite)   |

Documentation tracks develop and can be ahead of npm releases.

## Quick start

For a React project generating API clients:

```bash
pnpm add -D @dune2/cli oxfmt
pnpm add @dune2/tools @tanstack/react-query
pnpm exec dune init
# Configure Swagger input and output in dune.config.ts.
pnpm exec dune generateApi
```

Configure the shared request transport and QueryClientProvider as shown in the [complete guide](./docs/content/docs/quick-start.mdx).

## Development

Use the Node and pnpm versions specified in `.nvmrc` and `package.json`.

```bash
pnpm install --frozen-lockfile
pnpm run build
pnpm run test
pnpm run typecheck
pnpm run lint
pnpm run format:check
pnpm run check:exports
```

## Examples

- **Self-contained demo:** `pnpm --filter cli-api-gen demo:dev` after building. Generates three typed APIs from a synthetic OpenAPI file, starts a local mock server and React page, and demonstrates GET, POST, upload and error handling.
- **Automated end-to-end check:** `pnpm --filter cli-api-gen demo:check` generates, typechecks, runs HTTP/cache-isolation smoke tests, and builds the client.
- **Local playground:** [example/cli-api-gen](./example/cli-api-gen) also supports your own Swagger documents; the inputs and outputs in its original src directory remain gitignored.

## Documentation

```bash
pnpm --filter docs dev
pnpm run build:docs
pnpm run test:docs
```

The `docs` workspace uses Vite, TanStack Start, and Fumadocs. Package changes should include a changeset. The release workflow is separate from CI.

## License

[MIT](./LICENSE) © liaoyinglong
