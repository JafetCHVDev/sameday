// Worst case: a sale that crosses a full book (20 bids). Runs against its own
// window instance so the demo book stays clean. Prints the resources used.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { client, dep, newInvestor, UNIT } from './chain.ts';

const sh = (args: string[]) => execFileSync('stellar', args, { encoding: 'utf8' }).trim();
const config = JSON.stringify({
  admin: dep.admin, cash: dep.cash.contract, fee_to: dep.admin, fee_bps: 5, min_bid: '1000000000',
  cash_oracle: dep.cashOracle, cash_feed: { Other: 'USDC' }, cash_max_age_secs: 3600, max_depeg_bps: 50,
});
const id = sh(['contract', 'deploy', '--quiet', '--network', 'testnet', '--source-account', 'sameday-admin',
  '--wasm', 'target/wasm32v1-none/release/sameday_window.wasm', '--', '--config', config]);
const fund = dep.funds[0].contract;
sh(['contract', 'invoke', '--quiet', '--network', 'testnet', '--source-account', 'sameday-admin', '--id', id, '--',
  'list_fund', '--fund', fund, '--settings', JSON.stringify({ oracle: dep.navMirror, feed: { Stellar: fund }, max_age_secs: 93600, max_move_bps: 50, redemption_days: 3 })]);
console.log('stress window', id);

// Twenty different buyers: every fill then touches another account's trustline,
// which is the largest footprint a sale can have.
const exp = BigInt(Math.floor(Date.now() / 1000) + 86_400);
const bid = async (buyer: any, discount_bps: number) => (await client(id, buyer)).place_bid({
  buyer: buyer.publicKey(), fund, cash: 100n * UNIT, discount_bps, max_nav: 2n * 10n ** 8n, expires_at: exp,
} as any) as any;
const buyers: any[] = [];
while (buyers.length < 20) buyers.push(...await Promise.all([0, 1, 2, 3].map(() => newInvestor())));
for (const [i, b] of buyers.entries()) await (await bid(b, 5 + i)).signAndSend();

const measure = (tx: any) => {
  // stellar-sdk 17 returns plain XDR objects, so read fields, not methods.
  const data = tx.simulationData.transactionData;
  const res = data.resources;
  return {
    instructions: Number(res.instructions),
    diskReadBytes: Number(res.diskReadBytes ?? res.readBytes),
    writeBytes: Number(res.writeBytes),
    readEntries: res.footprint.readOnly.length,
    writeEntries: res.footprint.readWrite.length,
    resourceFeeXlm: Number(data.resourceFee) / 1e7,
  };
};

// The 21st bid: checks all 20 buyers and pushes out the weakest bid.
const late = await newInvestor();
const lateTx = await bid(late, 4);
const lateUse = measure(lateTx);
const lateSent = await lateTx.signAndSend();
lateSent.result.unwrap();
const bidReport = { ...lateUse, tx: lateSent.sendTransactionResponse?.hash };
console.log('bid into a full book', JSON.stringify(bidReport));

// Give the seller a buyer's shares too, so the sale can cross all 20 bids.
const seller = await newInvestor();
await (await (await client(fund, late)).transfer({ from: late.publicKey(), to: seller.publicKey(), amount: 1_000n * UNIT } as any) as any).signAndSend();
const tx: any = await (await client(id, seller)).sell({ seller: seller.publicKey(), fund, shares: 1_700n * UNIT, min_cash: 0n } as any);
const saleUse = measure(tx);
const sent = await tx.signAndSend();
const r = sent.result.unwrap();
const saleReport = { fills: r.fills.length, buyers: new Set(r.fills.map((f: any) => f.buyer)).size, cash: Number(r.cash) / 1e7, ...saleUse, tx: sent.sendTransactionResponse?.hash };
console.log('sale across a full book', JSON.stringify(saleReport));
writeFileSync(new URL('../docs/stress-testnet.json', import.meta.url), JSON.stringify({ window: id, bid: bidReport, sale: saleReport }, null, 2) + '\n');
