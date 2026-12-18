# Sameday

**Same-day cash for tokenized funds on Stellar.**

[![ci](https://github.com/JafetCHVDev/sameday/actions/workflows/ci.yml/badge.svg)](https://github.com/JafetCHVDev/sameday/actions/workflows/ci.yml)
[![NAV mirror and on-chain verify](https://github.com/JafetCHVDev/sameday/actions/workflows/mirror.yml/badge.svg)](https://github.com/JafetCHVDev/sameday/actions/workflows/mirror.yml)

Tokenized treasury funds on Stellar pay redemptions in one to three days, and
most of them cannot be sold on chain at all. Sameday lets buyers the issuer has
approved lock dollars and quote a small discount to NAV. A holder sells any
amount into the best of those bids in one transaction, and the price comes from
RedStone, behind a guard that stops trading on a doubtful price.

The contract never holds a single fund share. Shares move straight from seller
to buyer, so the issuer never has to approve a contract, and its approval,
freeze and clawback controls keep working on every trade.

- Live demo on testnet: https://jafetchvdev.github.io/sameday/
- Window contract: [`CAMDZIV3GBWYHH2CGMX3PSWXD2OMYYNEYQBAOXLAAFGA7JPUTHJOFOCZ`](https://stellar.expert/explorer/testnet/contract/CAMDZIV3GBWYHH2CGMX3PSWXD2OMYYNEYQBAOXLAAFGA7JPUTHJOFOCZ)
- End-to-end run with transaction hashes: [`docs/e2e-testnet.json`](docs/e2e-testnet.json)

## The problem

Stellar holds billions of dollars in tokenized funds, but those funds rarely
trade. RedStone Research (October 2026) measured that **83% of tokenized asset
value on Stellar had no on-chain market for a $100K sale**, and that selling
$100K of USDY, the one large fund with a DEX pool, lost about 10%.

The reason is the issuer's controls. Funds like BENJI require the issuer to
approve every holder, and almost all of them can freeze and claw back. An AMM
or a lending pool would have to hold the asset, so the issuer would have to
approve the contract itself, and frozen or clawed back balances would break it.
RedStone found no gated fund held by any smart contract. A holder who needs
cash today has to wait for redemption.

## Who it is for

- **Holders who need cash before redemption pays:** company treasuries, funds and
  protocols that park dollars in a tokenized treasury fund.
- **Trading desks the issuer has approved:** they earn the discount, then redeem
  at NAV or keep the shares.
- **Issuers:** holders get a way out, with no new integration and no loss of
  control.

## How Sameday works

1. **Buyers bid.** A trading desk the issuer has approved locks dollars and
   names a discount to NAV, for example 10 bps. For a fund that redeems in
   three days that is about 12% a year for the desk, which then redeems or
   holds the shares.
2. **Holders sell.** `sell(seller, fund, shares, min_cash)` walks the bids from
   the smallest discount up. For each fill the fund moves seller to buyer and
   the buyer's locked dollars move to the seller. All of it or none of it, in
   one transaction.
3. **The issuer stays in control.** The contract only holds dollars. A buyer
   the issuer freezes after bidding is skipped, a frozen seller cannot sell,
   and clawback still reaches shares bought here.
4. **Bad prices stop trading.** Every sale reads the fund's NAV from a SEP-40
   oracle (RedStone on mainnet) and checks the dollar's peg (Reflector).

```mermaid
sequenceDiagram
    participant D as Buyer desk (approved)
    participant W as Window contract
    participant S as Seller (approved)
    participant F as Fund asset (SAC)
    participant O as RedStone / Reflector
    D->>W: place_bid(cash, discount)
    Note over W: holds the dollars only
    S->>W: sell(shares, min_cash)
    W->>O: lastprice(fund), lastprice(USDC)
    W->>W: price guard
    loop best discount first
        W->>F: transfer(seller -> buyer)
        Note over F: issuer rules apply here
    end
    W->>S: dollars, minus 0.05% fee
```

## The price guard

A wrong NAV is the one thing that could move money unfairly, so any doubt stops
the sale.

| Check | Rule |
| --- | --- |
| Fresh | Oracle timestamp no older than the fund's limit (26 h; RedStone pushes these feeds about every 12 hours, so one missed update still trades) |
| Not from the future | No more than 60 s ahead of the ledger |
| No jump | NAV within `max_move_bps` (50) of the reference price, times the days since that reference |
| Slow reference | The reference moves at most once a day, so a broken feed cannot walk the price in small steps |
| Dollar on peg | USDC within 0.5% of one dollar, price under an hour old |
| Buyer cap | Each bid sets the highest NAV it accepts |
| Seller floor | Each sale sets the least cash it accepts |

## What else protects users

- **Cancel always works.** `cancel_bid` does not read the oracle, the issuer or
  the pause flag. A buyer can always take back unspent dollars.
- **No blocking.** A buyer whose transfer fails (frozen, deauthorized) is
  skipped instead of failing the sale.
- **No squatting.** A bid that could never trade is refused. When the book is
  full, bids that can no longer trade (frozen buyer, NAV above their cap) lose
  their place first, then the weakest bid goes to a better price or to more
  cash at the same price. Every bid that loses its place keeps its dollars.
- **Fees cannot block sales.** Fees build up in the contract and anyone can
  send them to the fee account with `collect_fees`.
- **Small admin.** The admin lists and pauses funds. It cannot touch bids, the
  fee is fixed at creation (capped at 0.10%, set to 0.05%), and there is no
  upgrade function.
- **Bounded work.** At most 20 bids per fund. The worst case, a sale that
  crosses 20 bids from 20 different buyers, went through on testnet with 13.5M
  instructions, 45 written entries and a 0.067 XLM resource fee
  ([`dc209079...`](https://stellar.expert/explorer/testnet/tx/dc209079ed61843737a570940f1a217c73291e3762bca82540eac552217ae0cc)).
  `node scripts/stress.ts` repeats the run; the numbers are in
  [`docs/stress-testnet.json`](docs/stress-testnet.json).

Threats, the test behind each defence, and the risks that remain are in
[`docs/security.md`](docs/security.md).

## What is on testnet

| Contract | Address | Role |
| --- | --- | --- |
| Window | `CAMDZIV3GBWYHH2CGMX3PSWXD2OMYYNEYQBAOXLAAFGA7JPUTHJOFOCZ` | Bids, sales, price guard |
| NAV mirror | `CAN7YOCFDDEYPMFL76Z3GSKUQ6NPGHCC5KSTVHIPZOQOQC7IXFWZC4UK` | Copies RedStone mainnet NAVs to testnet |
| Demo issuer | `CD6MQYC2CJBD2R2OQI352E4KKA3EF3BWM4JNPPRRWEBYCDMQLUFD6N3X` | Plays the issuer: approves holders, hands out test assets |
| tUSDY | `CDNFGWZABEV2OGHMKVL63GQIJPFSKAMMHDKBCLKKIRKZHK5OZ2HVFEDH` | Test fund priced like Ondo USDY, redemption 3 days |
| tJTRSY | `CC5GNWHAHJFG4PHWXAO4CSJQZ6MVBDBDYPALFCFS4KR6VBWEPCD72A2F` | Test fund priced like Centrifuge deJTRSY, redemption 1 day |
| tUSD | `CAJA4ZD77XU5SNAU5TNK7NH4KDKK6BFPQPKJ4X2DQIC2MWQB3NYIAHT2` | Test dollar |
| USDC peg | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | Reflector's public testnet oracle |

The fund assets are issued with the strictest flags (approval required,
revocable, clawback), like BENJI. Their prices are the real NAVs of USDY and
deJTRSY from RedStone's SEP-40 contract on Stellar mainnet
(`CBMGLKUQZVSAIL5CPDDAWSUY7MAKXISHMOZEVLMBUWBMFGHRJSR4WYRF`), copied with
RedStone's own timestamp so the staleness check sees the real age. All
addresses are also in [`deployments/testnet.json`](deployments/testnet.json).

The end-to-end run in [`docs/e2e-testnet.json`](docs/e2e-testnet.json) shows,
with transaction hashes: a sale settled in one transaction, the contract
holding zero fund shares afterwards, a frozen buyer skipped by the next sale
and then refunded, and an oversized sale refused before anything moved.

## Try it

Open the demo, click **Open a demo account** (a throwaway testnet key kept in
your browser), and the demo issuer approves you and sends 10,000 tUSD and 1,000
of each fund. Then sell, bid, or press **Freeze** to act as the issuer and
watch the sale skip you. A Stellar wallet (Varial, xBull, LOBSTR and others)
works too.

## How to run

The shortest way is the [live demo](https://jafetchvdev.github.io/sameday/). To
run the app yourself you only need Node 24 or later, with no environment
variables and no keys:

```bash
npm install && npm run dev    # http://localhost:5173, against the testnet contracts above
```

For the contracts and tests: Rust with the `wasm32v1-none` target, Stellar CLI 30 or later,
Node 24 or later.

```bash
npm install
cargo test           # 31 contract tests
npm test             # app math, price guard and error message tests
npm run dev          # the app on http://localhost:5173, against the testnet contracts above
```

To check the live deployment without any keys (NAVs match RedStone mainnet, guard open,
books funded, window holds no shares, every recorded transaction succeeded):

```bash
npm run verify
```

Agents and judges cloning the repo can also start from [`AGENTS.md`](AGENTS.md).

To deploy your own copy to testnet from nothing:

```bash
npm run deploy:testnet   # accounts, assets, contracts; writes deployments/testnet.json
npm run seed             # six buyer desks with bids
npm run e2e              # the end-to-end run, writes docs/e2e-testnet.json
```

`.github/workflows/mirror.yml` copies the RedStone NAVs to the mirror on a
schedule and on demand, then runs `npm run verify` against the deployment
(`npm run mirror` by hand, with `RELAYER_SECRET` set).

## Repository

```
contracts/window       the market: bids, sales, price guard (Rust, soroban-sdk 30)
contracts/nav-mirror   testnet copy of RedStone's SEP-40 interface
contracts/demo-issuer  testnet stand-in for a fund issuer
app/                   React app (Vite, stellar-sdk, Stellar Wallets Kit)
scripts/               deploy, seed, mirror and end-to-end scripts
docs/                  security notes, end-to-end and stress reports
```

## Limits, stated plainly

- Testnet only. The test funds copy real NAVs but are not the real funds.
- Funds must be Stellar assets with a SAC, like USDY, BENJI, USTRY, CETES or
  the WisdomTree funds. Contract tokens with their own transfer rules, such as
  Spiko's, would need an adapter.
- On mainnet the window would read RedStone directly and the mirror would go
  away. Buyers would be real desks the issuer approves, and whether a given
  fund allows holder-to-holder transfers is the issuer's decision.
- Not audited.

## Related work

RedStone has described Settle, an auction among approved liquidity providers
for liquidating tokenized collateral; it runs on EVM chains and RedStone names
Soroban as a next step. Octarine is listed in the Stellar ecosystem directory
as an RFQ marketplace for tokenized assets. Symbiotic's Liquid Lane pays
redemptions early from vault capital on other chains. Sameday is a small,
open-source, standing bid book on Soroban whose design goal is to never hold
the fund and to keep the issuer's controls intact.

## License

MIT
