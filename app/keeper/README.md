# FTW auto-settle keeper

A separate process from the room coordinator. It has **no custody** of user
assets and no admin rights. It can only submit the permissionless settlement
path once both sides have deposited and marked ready (session status `LOCKED`).

## Run

```bash
cd app
KEEPER_SECRET=... \
KEEPER_SECRET_KEY=suiprivkey... \
ROOM_URL=https://ftw-ag-room.onrender.com \
npm run keeper
```

Add to `package.json`:

```json
"keeper": "node keeper/keeper.mjs"
```

## Required room server env

```bash
KEEPER_SECRET=<same secret>
```

## Guarantees

- keeper cannot alter basket, counterparty, or recipients
- keeper cannot cancel or withdraw
- if keeper is offline, either participant can still settle manually
- only V2 rooms with `autoSettle` enabled are exposed
- host and taker deposit + ready in their own transactions

## Do not

- reuse treasury/admin keys
- give this key upgrade or fee-policy rights
- put the secret in frontend env
