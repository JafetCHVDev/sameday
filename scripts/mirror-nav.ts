// Copies each demo fund's NAV from RedStone on Stellar mainnet to the testnet
// mirror, keeping RedStone's own timestamp so the window's staleness check
// sees the real age of the price. Runs on a schedule (see .github/workflows).
import { Address, Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { client, dep, MAINNET, REDSTONE_SEP40, view } from './chain.ts';

const secret = process.env.RELAYER_SECRET;
if (!secret) throw new Error('RELAYER_SECRET is not set');
const relayer = Keypair.fromSecret(secret);
const mirror = client(dep.navMirror, relayer);

for (const fund of dep.funds) {
  const asset = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Stellar'), new Address(fund.mainnetFeed).toScVal()]);
  const live = await view(MAINNET.rpcUrl, MAINNET.passphrase, REDSTONE_SEP40, 'lastprice', asset);
  if (!live) throw new Error(`RedStone has no price for ${fund.mirrors}`);
  const current = await (await client(dep.navMirror)).lastprice({ asset: { tag: 'Stellar', values: [fund.contract] } } as any);
  const have = current.result;
  if (have && BigInt(have.timestamp) >= BigInt(live.timestamp)) {
    console.log(`${fund.code}: already at ${fmt(live.price)} from ${iso(live.timestamp)}`);
    continue;
  }
  const tx = await (await mirror).set_price({
    asset: { tag: 'Stellar', values: [fund.contract] },
    price: BigInt(live.price),
    timestamp: BigInt(live.timestamp),
  } as any);
  await tx.signAndSend();
  console.log(`${fund.code}: ${fmt(live.price)} (RedStone ${fund.mirrors}, ${iso(live.timestamp)})`);
}

function fmt(p: bigint | string) { return (Number(p) / 1e8).toFixed(6); }
function iso(t: bigint | string) { return new Date(Number(t) * 1000).toISOString(); }
void nativeToScVal;
