# Publishing

Consumer packages are published to npm under the **`materialssystems`**
organization.

| Package | 0.1.0 status |
|---|---|
| `@materialssystems/cad-kernel` | Published |
| `@materialssystems/cad-core` | Submitted via npm **staged publishing**; awaiting maintainer 2FA approval on npmjs.com |

Check whether cad-core is live yet:

```sh
npm view @materialssystems/cad-core dist-tags
```

Until approval, that command may 404 or only show a placeholder such as
`0.0.0-stage`. After approval, `latest` should point at `0.1.0`.

This repository does **not** publish on git tags or on push. Use
`npm publish` / `npm stage publish` locally or the manual GitHub Actions
workflow. Do not publish from CI until `NPM_TOKEN` is set on the GitHub
repository.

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
| `@materialssystems/cad-kernel` | `packages/cad-core/src/kernel/pkg` | Apache-2.0 |
| `@materialssystems/cad-core` | `packages/cad-core` | Apache-2.0 |

`cad-demo` and the workspace root stay `private`.

## Order

`cad-core` vendors the committed WASM in `dist/kernel/pkg` and does not
depend on the kernel package at runtime. Publish kernel first so a
standalone WASM install exists, then the TypeScript library:

```sh
pnpm install
pnpm --filter @materialssystems/cad-core build
pnpm --filter @materialssystems/cad-kernel pack --dry-run
pnpm --filter @materialssystems/cad-core pack --dry-run

# First org-scoped release (cad-core 0.1.0 used this path):
#   cd packages/cad-core/src/kernel/pkg && npm stage publish
#   cd packages/cad-core && npm stage publish
# then a maintainer approves with 2FA (see Staged publishing below).
#
# Later releases, once the package exists and 2FA/tokens allow a direct publish:
#   pnpm --filter @materialssystems/cad-kernel publish --access public
#   pnpm --filter @materialssystems/cad-core publish --access public
```

Do not pass `--tag` / create git tags from this workflow. Do not run
`npm publish` against `apps/demo` or the repo root.

Rebuild the WASM (optional, needs Rust + wasm-pack) with
`pnpm build:wasm`. That command uses `--no-pack` so it does not overwrite
the kernel `package.json`.

## Staged publishing (approval step)

New org-scoped packages often go through npm **staged publishing**
instead of becoming installable from `npm publish` immediately.

Requires npm CLI 11.15.0+ and Node 22.14.0+. Staging itself does not
prompt for 2FA; **approval does**.

1. Submit (no 2FA): `npm stage publish` from the package directory
   (after `pnpm --filter @materialssystems/cad-core build` for cad-core).
2. Review: `npm stage list`, `npm stage view <stage-id>`, or the
   **Staged Packages** tab on npmjs.com. Optional:
   `npm stage download <stage-id>`.
3. Approve with 2FA: `npm stage approve <stage-id>` or **Approve** on
   npmjs.com. Reject with `npm stage reject <stage-id>` (also 2FA).

Until a maintainer approves, the staged tarball is not the public
`latest` dist-tag. Confirm with:

```sh
npm view @materialssystems/cad-core dist-tags
npm view @materialssystems/cad-kernel dist-tags
```

`@materialssystems/cad-core@0.1.0` is in this staged state; a maintainer
must complete the 2FA approval before hosts can `npm install` it.

## Checklist

- Version in each package `package.json` matches the changelog.
- `pnpm test`, `pnpm typecheck`, `pnpm check:boundary`, and `pnpm build`
  succeed.
- `npm pack --dry-run` for each consumer package lists only the intended
  files (`dist` / WASM, README, LICENSE, NOTICE, THIRD_PARTY_NOTICES).
- After staging cad-core, a maintainer has approved it (2FA) and
  `npm view @materialssystems/cad-core dist-tags` shows `latest: 0.1.0`.
