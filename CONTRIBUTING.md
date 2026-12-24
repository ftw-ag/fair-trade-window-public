# Contributing

FTW is an open settlement testnet, and practical feedback from traders,
builders, issuers and security reviewers is useful.

Questions or partnership enquiries: [hello@ftw.ag](mailto:hello@ftw.ag).

## Where to start

- Use [issues](https://github.com/ftw-ag/fair-trade-window-public/issues) for
  reproducible bugs, confusing trade states and feature proposals.
- Use Discussions for questions and longer design conversations.
- Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).
  Do not put a vulnerability, private key, seed phrase or `.env` value in a
  public issue.

This repository is the public source release for FTW. Maintainers review and
test accepted changes before the next public release. Open an issue first for
anything larger than a small fix.

## Checks before sending a change

```bash
npm --prefix app ci
npm --prefix app run build
npm --prefix app run test:room-security
npm --prefix app run test:content
```

For Move changes, run `sui move build` in `settlement-v2/`.

## Rules

- Do not commit secrets, private keys, seed phrases or `.env` files.
- Do not put production admin keys or authority caps in the public tree.
- Keep the token, custody, title and audit claims accurate — this is a Sui
  testnet with no token, no custody and no completed external audit.
- Sign commits off with `git commit -s`; see [DCO.md](DCO.md).
- By contributing, you agree that your contribution is licensed under the MIT
  license in [LICENSE](LICENSE), unless a directory says otherwise.
