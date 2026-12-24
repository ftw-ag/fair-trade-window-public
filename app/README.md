# FTW.AG frontend

React + Vite frontend for FTW.AG.

## Run

```bash
npm install
npm run room    # WebSocket room server on :8787
npm run dev     # Vite on :5173
# or, for the laptop + phone test:
npm run lan     # starts both and prints a QR code
```

`VITE_ROOM_WS_URL` defaults to `ws://127.0.0.1:8787`. See `.env.example`.

## Deploy

- **Vercel:** root `app`, framework Vite (`vercel.json` is included). Set
  `VITE_ROOM_WS_URL=wss://<room-host>` in Production.
- **Room server:** Render/Fly using `npm run room` and `PORT`. It is a long-lived
  WebSocket process; do not deploy it as a serverless function.

## Tests

```bash
node scripts/room-test.mjs
node scripts/onchain-test.mjs
npm run e2e
```

`room-test.mjs` needs the room server running. `onchain-test.mjs` talks to Sui
testnet and needs the public faucet. Use `APP_URL=http://<laptop-ip>:5173 npm run e2e`
to exercise the LAN host-aware room URL.

## Wallet

The app uses the **Wallet Standard** directly, so it connects to any Sui wallet
that implements `standard:connect`, `sui:signPersonalMessage`, and
`sui:signAndExecuteTransaction`. The Sui Wallet extension and the Sui Wallet
mobile in-app browser both work. No private key is stored by the app.

dapp-kit is intentionally absent: its bundled client uses the retired public
JSON-RPC. The app reads chain state through `SuiGrpcClient` and lets the wallet
execute transactions.
