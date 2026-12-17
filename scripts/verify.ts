// Read-only check of everything the README claims about the testnet
// deployment. Needs no keys and sends no transactions:
//
//   npm run verify
//
// It confirms that the mirrored NAVs match RedStone on Stellar mainnet, that
// the price guard is open, that each book has depth, that the window holds no
// fund shares, and that every transaction recorded in docs/ succeeded.
import { readFileSync } from 'node:fs';
import { Address, xdr } from '@stellar/stellar-sdk';
import { dep, MAINNET, REDSTONE_SEP40, usd, view } from './chain.ts';

const HORIZON = 'https://horizon-testnet.stellar.org';
const T = { rpc: dep.rpcUrl, pass: dep.networkPassphrase };
const addr = (a: string) => new Address(a).toScVal();
const stellarAsset = (a: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Stellar'), addr(a)]);

let failed = 0;
function report(ok: boolean, what: string, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${detail ? `  (${detail})` : ''}`);
}
const ageMin = (ts: bigint | number) => Math.round((Date.now() / 1000 - Number(ts)) / 60);
const nav = (p: bigint | number) => (Number(p) / 1e8).toFixed(6);

console.log(`Sameday on Stellar testnet, window ${dep.window}\n`);

for (const f of dep.funds) {
  const live = await view(MAINNET.rpcUrl, MAINNET.passphrase, REDSTONE_SEP40, 'lastprice', stellarAsset(f.mainnetFeed));
  const mirror = await view(T.rpc, T.pass, dep.navMirror, 'lastprice', stellarAsset(f.contract));
  const same = !!live && !!mirror && BigInt(live.price) === BigInt(mirror.price) && BigInt(live.timestamp) === BigInt(mirror.timestamp);
  const behind = !!live && !!mirror && BigInt(mirror.timestamp) < BigInt(live.timestamp);
  report(same || behind, `${f.code} NAV mirrors RedStone ${f.mirrors} on mainnet`,
    same ? `${nav(mirror.price)}, ${ageMin(mirror.timestamp)} min old` : behind ? 'RedStone has a newer price; the hourly mirror will copy it' : 'mismatch');

  try {
    const p = await view(T.rpc, T.pass, dep.window, 'nav', addr(f.contract));
    report(true, `${f.code} price guard is open`, `window accepts NAV ${nav(p.price)}`);
  } catch (e) {
    const code = String((e as Error).message).match(/Error\(Contract, #(\d+)\)/)?.[1];
    const why: Record<string, string> = { '13': 'no price', '14': 'price too old', '15': 'price dated in the future', '16': 'moved beyond the daily band', '17': 'USDC off its peg' };
    report(false, `${f.code} price guard is open`, code ? why[code] ?? `error #${code}` : String(e));
  }

  const book: any[] = await view(T.rpc, T.pass, dep.window, 'book', addr(f.contract));
  const open = book.filter((b) => BigInt(b.cash) > 0n);
  const cash = open.reduce((s, b) => s + BigInt(b.cash), 0n);
  report(open.length > 0, `${f.code} book has bids`, `${open.length} bids, ${usd(cash)} tUSD locked`);

  const held = BigInt(await view(T.rpc, T.pass, f.contract, 'balance', addr(dep.window)));
  report(held === 0n, `window holds no ${f.code} shares`, `balance ${usd(held)}`);
}

const usdc = await view(T.rpc, T.pass, dep.cashOracle, 'lastprice',
  xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol('USDC')]));
if (usdc) {
  const dev = Math.abs(Number(usdc.price) / 1e14 - 1) * 10_000;
  report(dev <= 50, 'USDC peg from Reflector is within 50 bps', `${dev.toFixed(1)} bps, ${ageMin(usdc.timestamp)} min old`);
} else report(false, 'USDC peg from Reflector', 'no price');

// Every transaction hash recorded in the docs must exist and have succeeded.
const hashes = new Set<string>();
const collect = (v: unknown): void => {
  if (typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)) hashes.add(v);
  else if (v && typeof v === 'object') Object.values(v).forEach(collect);
};
for (const file of ['e2e-testnet.json', 'stress-testnet.json']) {
  collect(JSON.parse(readFileSync(new URL(`../docs/${file}`, import.meta.url), 'utf8')));
}
for (const h of hashes) {
  const r = await fetch(`${HORIZON}/transactions/${h}`);
  const body: any = r.ok ? await r.json() : null;
  report(!!body?.successful, `transaction ${h.slice(0, 8)} succeeded`, body ? `ledger ${body.ledger}, ${body.created_at}` : `HTTP ${r.status}`);
}

console.log(failed ? `\n${failed} check(s) failed.` : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
