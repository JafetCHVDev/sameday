# AGENTS.md

Notes for anyone, human or agent, who clones this repository to build, run or
judge it. The README explains what Sameday is; this file is only the commands.

## Requirements

- Node 24 or later (the scripts are TypeScript run directly by Node).
- For the contracts: Rust stable with the `wasm32v1-none` target. Stellar CLI
  30 or later only if you deploy your own copy.
- No environment variables, keys or accounts are needed to run, test or verify.

## Run the app

```bash
npm install
npm run dev          # http://localhost:5173, talks to the live testnet contracts
```

In the app, click **Open a demo account**. It creates a throwaway testnet key
in the browser, and the demo issuer approves it and sends 10,000 tUSD and
1,000 of each test fund. Then sell, bid, or press **Freeze** to act as the
issuer.

## Check the deployment on chain

```bash
npm run verify
```

Read-only, no keys, no transactions. Every line is PASS or FAIL, and it exits
non-zero on any FAIL. It checks that:

- each fund's testnet NAV equals RedStone's price on Stellar mainnet, with the
  same timestamp;
- the window's price guard accepts that NAV (fresh, within the daily band,
  USDC on its peg per Reflector);
- each book has bids with locked tUSD;
- the window contract holds zero fund shares;
- every transaction hash in `docs/e2e-testnet.json` and
  `docs/stress-testnet.json` exists on testnet and succeeded.

If the guard check fails with "price too old", RedStone has not pushed an
update for over a day (it pushes about every 12 hours); sales resume when
it does. This is the guard doing its job, not a bug.

## Tests and lint

```bash
cargo test                                # 31 contract tests
cargo clippy --all-targets -- -D warnings
cargo fmt --all --check
npm test                                  # app number and error message tests
npm run build                             # type check and production build
```

CI runs all of these on every push (`.github/workflows/ci.yml`).

## Where things are

| Path | What |
| --- | --- |
| `contracts/window/src/lib.rs` | bids, sales, book ordering and eviction |
| `contracts/window/src/guard.rs` | NAV freshness, daily band, USDC peg |
| `contracts/window/src/test.rs` | contract tests, one per rule |
| `app/src/lib/chain.ts` | every read and write the app makes |
| `scripts/` | deploy, seed, mirror, e2e, stress and verify |
| `deployments/testnet.json` | all testnet addresses |
| `docs/security.md` | threat model and residual risks |

## Deploy your own copy (optional)

```bash
npm run deploy:testnet   # needs the Stellar CLI; creates accounts, assets, contracts
npm run seed             # six buyer desks with bids
npm run e2e              # writes docs/e2e-testnet.json
```

This overwrites `deployments/testnet.json`. The hourly NAV mirror needs a
`RELAYER_SECRET` for the relayer key the deploy script created.
