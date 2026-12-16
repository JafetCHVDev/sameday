// End-to-end run on testnet against the deployed contracts. Every step is a
// real transaction; the report keeps the hashes so anyone can check them.
import { writeFileSync } from 'node:fs';
import { client, dep, newInvestor, server, UNIT, usd } from './chain.ts';

const fund = dep.funds[0];
const report: any = { network: 'testnet', window: dep.window, fund: fund.code, at: new Date().toISOString(), steps: [] };
const step = (name: string, data: any) => { report.steps.push({ name, ...data }); console.log(`- ${name}`, JSON.stringify(data, (_, v) => typeof v === 'bigint' ? v.toString() : v)); };
const tok = async (id: string, who: string) => BigInt((await (await client(id)).balance({ id: who } as any)).result);
const ok = (x: any) => (x && typeof x.unwrap === 'function' ? x.unwrap() : x);
const hashOf = (s: any) => s.sendTransactionResponse?.hash ?? s.getTransactionResponse?.txHash;

// A small, eager buyer at 1 bps so the sale has to cross two bids.
const eager = await newInvestor();
const eagerWin = await client(dep.window, eager);
const placed = await (await eagerWin.place_bid({ buyer: eager.publicKey(), fund: fund.contract, cash: 200n * UNIT, discount_bps: 1, max_nav: 2n * 10n ** 8n, expires_at: BigInt(Math.floor(Date.now() / 1000) + 86_400) } as any)).signAndSend();
step('eager buyer bids 200 tUSD at 1 bps', { buyer: eager.publicKey(), bid: Number(ok(placed.result)), tx: hashOf(placed) });

const seller = await newInvestor();
const cashBefore = await tok(dep.cash.contract, seller.publicKey());
const win = await client(dep.window, seller);
step('seller approved by the issuer and holds shares', { seller: seller.publicKey(), shares: usd(await tok(fund.contract, seller.publicKey())) });

const nav = ok((await win.nav({ fund: fund.contract } as any)).result);
const shares = 100n * UNIT;
const quote = ok((await win.quote({ seller: seller.publicKey(), fund: fund.contract, shares } as any)).result);
step('quote for 100 shares', { nav: Number(nav.price) / 1e8, navAgeMin: Math.round((Date.now() / 1000 - Number(nav.timestamp)) / 60), cash: usd(quote.cash), fee: usd(quote.fee), fills: quote.fills.length });

const sellTx = await win.sell({ seller: seller.publicKey(), fund: fund.contract, shares, min_cash: quote.cash } as any);
const cpu = (sellTx.simulationData?.transactionData as any)?.build?.().resources().instructions();
const sold = await sellTx.signAndSend();
const r = ok(sold.result);
step('sale settles in one transaction', {
  tx: hashOf(sold), cash: usd(r.cash), fee: usd(r.fee), cpuInstructions: cpu,
  fills: r.fills.map((f: any) => ({ bid: Number(f.id), buyer: f.buyer, shares: usd(f.shares), cash: usd(f.cash), discountBps: f.discount_bps })),
  sellerReceived: usd((await tok(dep.cash.contract, seller.publicKey())) - cashBefore),
  windowHoldsFund: usd(await tok(fund.contract, dep.window)),
});

// The issuer freezes the eager buyer (here the buyer freezes itself through
// the demo issuer). The next sale walks past it.
const frz = await (await (await client(dep.demoIssuer, eager)).set_own_freeze({ investor: eager.publicKey(), fund: fund.contract, frozen: true } as any)).signAndSend();
const eagerLeft = ok((await win.bid({ id: ok(placed.result) } as any)).result);
const q2 = ok((await win.quote({ seller: seller.publicKey(), fund: fund.contract, shares: 10n * UNIT } as any)).result);
step('issuer freezes a buyer; sales skip it', { tx: hashOf(frz), frozenBidStillHas: usd(eagerLeft.cash), nextFillGoesTo: q2.fills[0].buyer, skipped: q2.fills.every((f: any) => f.buyer !== eager.publicKey()) });
const cancel = await (await eagerWin.cancel_bid({ id: ok(placed.result) } as any)).signAndSend();
step('frozen buyer still gets its unspent cash back', { tx: hashOf(cancel), refunded: usd(ok(cancel.result)) });

// Too big for the book: refused before anything moves.
const big = (await win.quote({ seller: seller.publicKey(), fund: fund.contract, shares: 100_000n * UNIT } as any)).result as any;
step('oversized sale is refused before anything moves', { refused: big.isErr(), error: big.isErr() ? big.unwrapErr().message : null });

report.explorer = `https://stellar.expert/explorer/testnet/contract/${dep.window}`;
writeFileSync(new URL('../docs/e2e-testnet.json', import.meta.url), JSON.stringify(report, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2) + '\n');
void server;
