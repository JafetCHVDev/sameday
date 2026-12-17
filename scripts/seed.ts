// Puts six buyer desks in the book so the demo has real depth. A desk is an
// approved buyer that locks cash and quotes a discount to NAV. Pass desk letters
// to add only those: `npm run seed -- D E F`.
import { readFileSync, writeFileSync } from 'node:fs';
import { client, dep, newInvestor, UNIT, usd } from './chain.ts';

const [usdy, jtrsy] = dep.funds;
const desks = [
  { name: 'Desk A', bids: [[usdy, 4_000n, 10], [jtrsy, 4_000n, 6]] },
  { name: 'Desk B', bids: [[usdy, 3_000n, 18], [jtrsy, 3_000n, 15]] },
  { name: 'Desk C', bids: [[usdy, 2_500n, 35]] },
  { name: 'Desk D', bids: [[usdy, 10_000n, 14]] },
  { name: 'Desk E', bids: [[usdy, 10_000n, 22]] },
  { name: 'Desk F', bids: [[jtrsy, 10_000n, 9]] },
] as const;

const only = process.argv.slice(2);
const file = new URL('../deployments/testnet-seed.json', import.meta.url);
const out: any[] = only.length ? JSON.parse(readFileSync(file, 'utf8')) : [];
const week = BigInt(Math.floor(Date.now() / 1000) + 85 * 86_400);
for (const desk of desks.filter((d) => !only.length || only.includes(d.name.slice(-1)))) {
  const kp = await newInvestor();
  const window = await client(dep.window, kp);
  for (const [fund, cash, bps] of desk.bids) {
    const tx = await window.place_bid({
      buyer: kp.publicKey(), fund: fund.contract, cash: cash * UNIT,
      discount_bps: bps, max_nav: 2n * 10n ** 8n, expires_at: week,
    } as any);
    const sent = await tx.signAndSend();
    const hash = sent.sendTransactionResponse?.hash;
    console.log(`${desk.name} bids ${usd(cash * UNIT)} tUSD for ${fund.code} at ${bps} bps under NAV (${hash})`);
    out.push({ desk: desk.name, buyer: kp.publicKey(), fund: fund.code, cash: Number(cash), discountBps: bps, id: Number((sent.result as any)?.unwrap?.() ?? sent.result), tx: hash });
  }
}
writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
