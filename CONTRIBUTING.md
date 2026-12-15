# Contributing

Pull requests are welcome.

## Before you start

- For larger changes, please open an issue first to discuss the approach.
- Keep the core neutral: no host-app branding, logos, remote services or
  environment-specific URLs in `packages/cad-core` or `apps/demo`.
  `pnpm check:boundary` enforces this.

## Development

```sh
pnpm install
pnpm dev              # build cad-core, then run the demo
pnpm typecheck
pnpm lint
pnpm test
pnpm check:boundary
pnpm build            # library dist + demo
```

Please add or update tests for behaviour you change, and make sure all
commands above pass before opening a pull request.

## Developer Certificate of Origin (sign-off)

Contributions are accepted under the Apache License 2.0 (inbound = outbound).
We suggest signing off every commit under the
[Developer Certificate of Origin](https://developercertificate.org/):

```sh
git commit -s -m "Describe your change"
```

This adds a line such as:

```
Signed-off-by: Your Name <your@email>
```

By signing off you certify that you wrote the change or otherwise have the
right to submit it under the project's licence.
