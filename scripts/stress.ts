// Worst case: a sale that crosses a full book (20 bids). Runs against its own
// window instance so the demo book stays clean. Prints the resources used.
import { execFileSync } from 'node:child_process';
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

const buyer = await newInvestor();
const w = await client(id, buyer);
const exp = BigInt(Math.floor(Date.now() / 1000) + 86_400);
for (let i = 0; i < 20; i++) {
  await (await w.place_bid({ buyer: buyer.publicKey(), fund, cash: 100n * UNIT, discount_bps: 5 + i, max_nav: 2n * 10n ** 8n, expires_at: exp } as any)).signAndSend();
}
const seller = await newInvestor();
// Give the seller the buyer's shares too, so the sale can cross all 20 bids.
await (await (await client(fund, buyer)).transfer({ from: buyer.publicKey(), to: seller.publicKey(), amount: 1_000n * UNIT } as any)).signAndSend();
const ws = await client(id, seller);
const tx: any = await ws.sell({ seller: seller.publicKey(), fund, shares: 1_700n * UNIT, min_cash: 0n } as any);
// stellar-sdk 17 returns plain XDR objects, so read fields, not methods.
const data = tx.simulationData.transactionData;
const res = data.resources;
const sent = await tx.signAndSend();
const r = sent.result.unwrap();
console.log(JSON.stringify({
  fills: r.fills.length,
  cash: Number(r.cash) / 1e7,
  instructions: Number(res.instructions),
  diskReadBytes: Number(res.diskReadBytes ?? res.readBytes),
  writeBytes: Number(res.writeBytes),
  readEntries: res.footprint.readOnly.length,
  writeEntries: res.footprint.readWrite.length,
  resourceFeeXlm: Number(data.resourceFee) / 1e7,
  tx: sent.sendTransactionResponse?.hash,
}));
