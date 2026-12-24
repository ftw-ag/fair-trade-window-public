# Security Policy

FTW.AG operates a settlement testnet on Sui. The source in this repository is
provided for review and testing.

## Reporting a vulnerability

Please report suspected vulnerabilities privately through GitHub's
[security advisory form](https://github.com/ftw-ag/fair-trade-window-public/security/advisories/new),
or email [hello@ftw.ag](mailto:hello@ftw.ag) with the subject "Security report".
Please do not open a public issue for a vulnerability. We aim to acknowledge
within 72 hours and to coordinate disclosure before details are published.

## Deployment status

- Sui testnet only. No mainnet deployment is live.
- The external contract audit has not been completed.
- Settlement-v2 administrative authority, including the ProtocolConfig
  admin/treasury, FeePolicy admin, current UpgradeCap and timelock
  administration, is held by the 2-of-3 multisig at
  `0x448c31b2c45059637fed544babd89239433bbf60847afd00891d8369f7080d0a`.
- Fee and configuration changes are subject to 48-hour timelocks.
- The previous single-key legacy capabilities were revoked on 2026-12-24.
  The current UpgradeCap is controlled by the multisig.
- FTW.AG has not issued a token, does not take custody of user assets and does
  not provide legal-title or listing services.

On-chain ownership was verified on 2026-12-24.

## Security requirements

- Contributions must not include credentials, private keys, seed phrases or
  environment files. Use an approved secret manager for deployed services.
- Production signing keys must not be placed in test wallets or
  browser-accessible configuration.
- Protocol upgrades require multisig approval, code review and a testnet smoke
  test.
- Only the protocol authority addresses recorded on chain and in the
  deployment registry in `app/shared/` may authorise administrative changes.

## Disclosure

Please allow us to investigate and remediate a report before publishing details.
We will coordinate disclosure with the reporter.
