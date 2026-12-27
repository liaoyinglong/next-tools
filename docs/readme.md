# Documentation

Live: https://liaoyinglong.github.io/next-tools/

Chinese documentation lives in `content/docs`. Start with `index.mdx` (package overview) or `quick-start.mdx` (end-to-end example).

From the repository root:

```bash
pnpm install --frozen-lockfile
pnpm run build
pnpm --filter docs dev
pnpm run build:docs
pnpm run test:docs
```

CI builds the docs and runs the API demo. Deploying to GitHub Pages is a separate workflow.
