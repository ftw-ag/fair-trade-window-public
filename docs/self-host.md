# Self-host the FTW venue

The public source release contains the live testnet venue app and its current
settlement contracts.

## Components

```text
app/            Vite + React venue and room server
settlement-v2/  current live settlement contracts
```

## Local venue

```bash
npm --prefix app ci
npm --prefix app run build
```

The built app is `app/dist`.

For local development, start the room server and the Vite app from `app/`:

```bash
npm run room
npm run dev
```

## Configuration

Set `VITE_*` values for the app build. Never commit `.env` files or keys.

```text
VITE_ROOM_WS_URL
VITE_TAPE_API_URL
```

The app can generate a local test wallet. Never add a wallet secret to a
`VITE_*` variable; Vite exposes it in the client bundle.

## What is not included

```text
production admin and upgrade capabilities
hosted service configuration and secrets
issuer and attestor agreements
customer and counterparty data
production settlement tape
FTW.AG name and marks
```

## License

The source code is licensed under the MIT License. See `LICENSE` in the
repository root.
