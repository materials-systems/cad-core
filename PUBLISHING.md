# Publishing

Consumer packages are published to npm under the **`materials-systems`**
organization. Create that org on npm (and add publishers) before the first
release. Do not publish from CI until `NPM_TOKEN` is set on the GitHub
repository.

This repository does **not** publish on git tags or on push. Use
`npm publish` locally or the manual GitHub Actions workflow.

## Auth

```sh
npm login
# or, for CI / non-interactive:
#   export NPM_TOKEN=npm_...
#   npm config set //registry.npmjs.org/:_authToken "$NPM_TOKEN"
```

The workflow `.github/workflows/publish.yml` reads `secrets.NPM_TOKEN`
(`workflow_dispatch` only).

## Packages (0.1.0)

| Package | Directory | License |
|---|---|---|
| `@materials-systems/cad-kernel` | `packages/cad-core/src/kernel/pkg` | Apache-2.0 |
| `@materials-systems/cad-core` | `packages/cad-core` | Apache-2.0 |

`cad-demo` and the workspace root stay `private`.

## Order

`cad-core` vendors the committed WASM in `dist/kernel/pkg` and does not
depend on the kernel package at runtime. Publish kernel first so a
standalone WASM install exists, then the TypeScript library:

```sh
pnpm install
pnpm --filter @materials-systems/cad-core build
pnpm --filter @materials-systems/cad-kernel pack --dry-run
pnpm --filter @materials-systems/cad-core pack --dry-run

# from each package directory, after a dry-run looks right:
pnpm --filter @materials-systems/cad-kernel publish --access public
pnpm --filter @materials-systems/cad-core publish --access public
```

Do not pass `--tag` / create git tags from this workflow. Do not run
`npm publish` against `apps/demo` or the repo root.

Rebuild the WASM (optional, needs Rust + wasm-pack) with
`pnpm build:wasm`. That command uses `--no-pack` so it does not overwrite
the kernel `package.json`.

## Checklist

- Version in each package `package.json` matches the changelog.
- `pnpm test`, `pnpm typecheck`, `pnpm check:boundary`, and `pnpm build`
  succeed.
- `npm pack --dry-run` for each consumer package lists only the intended
  files (`dist` / WASM, README, LICENSE, NOTICE, THIRD_PARTY_NOTICES).
