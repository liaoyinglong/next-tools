# cli-api-gen example

This directory is a local playground for `@dune2/cli`, not a self-contained
example. The `dune.config.ts` points at `./src/swagger/*.json` inputs and
outputs to `./src/apis/*`, both of which are gitignored.

To use it:

1. Put your Swagger/OpenAPI JSON files under `./src/swagger/` (or edit
   `dune.config.ts` to point at remote URLs).
2. Run:

```bash
pnpm dune generateApi
```

Generated files land in `./src/apis/` and stay untracked.

## Self-contained demo (no private Swagger required)

From the repository root, after installing dependencies and building packages:

```bash
pnpm --filter cli-api-gen demo:dev
pnpm --filter cli-api-gen demo:check
```

The first command generates TypeScript clients from `demo/swagger.json`, then starts a Vite React app and mock HTTP API on localhost. The second also runs TypeScript checking, actual GET/POST/upload/error/auth tests, QueryClient isolation tests, and the browser bundle build.

`demo/generated` is generated locally and ignored. The synthetic tokens demo-a and demo-b only work against the example server. Use your own transport and per-request authentication in production.
