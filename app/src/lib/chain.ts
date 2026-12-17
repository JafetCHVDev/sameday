// Everything the app reads from or sends to Stellar. Reads are simulations, so
// they need no account; writes go through whichever signer is connected.
import {
  Account, Address, Asset, BASE_FEE, Contract, Horizon, Keypair, Operation, rpc, scValToNative,
  TransactionBuilder, xdr, contract, Networks, nativeToScVal,
} from '@stellar/stellar-sdk';
import { dep, MAINNET_RPC, REDSTONE_SEP40, type Fund } from './config.ts';

export const server = new rpc.Server(dep.rpcUrl);
const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');
const READER = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';

export type Signer = {
  address: string;
  kind: 'demo' | 'wallet';
  sign: (txXdr: string) => Promise<string>;
};

export type PriceData = { price: bigint; timestamp: bigint };
export type Bid = {
  id: bigint; buyer: string; fund: string; cash: bigint; discount_bps: number;
  max_nav: bigint; expires_at: bigint; bought: bigint;
};
export type Fill = { id: bigint; buyer: string; shares: bigint; cash: bigint; discount_bps: number };
export type Receipt = { shares: bigint; cash: bigint; fee: bigint; nav: bigint; nav_at: bigint; fills: Fill[] };
export type FundState = {
  settings: { max_age_secs: bigint; max_move_bps: number; redemption_days: number };
  paused: boolean;
  reference: { price: bigint; at: bigint };
};

/** Contract errors, worded for the person using the app. */
export const ERRORS: Record<number, string> = {
  1: 'Configuration rejected.',
  2: 'This fund is not listed.',
  3: 'That bid no longer exists.',
  4: 'Trading in this fund is paused.',
  5: 'Enter an amount above zero.',
  6: 'Bids start at 100 tUSD.',
  7: 'Discounts above 20% are not accepted.',
  8: 'Expiry must be in the future and within 90 days.',
  9: 'The issuer has not approved this account to hold the fund.',
  10: 'The book is full. Offer a smaller discount, or more cash at the same discount.',
  11: 'Not enough bids right now to buy that many shares.',
  12: 'The price moved and the sale would pay less than your minimum.',
  13: 'The oracle has no price for this fund.',
  14: 'The oracle price is too old, so sales are stopped.',
  15: 'The oracle price is dated in the future, so sales are stopped.',
  16: 'NAV moved more than this fund can move in a day, so sales are stopped.',
  17: 'The dollar token is off its peg, so sales are stopped.',
  18: 'Amount too large.',
  19: 'Your highest NAV is below the current NAV, so the bid could never trade.',
};

export function explain(e: unknown): string {
  const text = String((e as any)?.message ?? e);
  // Asset contract failures carry their own error numbers, so match their
  // messages before reading a code as one of ours.
  if (/trustline entry is missing|op_no_trust/i.test(text)) return 'This account has no trustline for one of the assets yet.';
  if (/balance is not sufficient|resulting balance is not within/i.test(text)) return 'Not enough balance for that amount.';
  if (/is deauthorized|not authorized/i.test(text)) return 'The issuer has not approved this account for that asset.';
  if (/rejected|declined|denied|cancel/i.test(text) && !/Error\(Contract/.test(text)) return 'The wallet declined the request.';
  const code = text.match(/Error\(Contract, #(\d+)\)/);
  if (code && ERRORS[Number(code[1])]) return ERRORS[Number(code[1])];
  // Results unwrapped by the SDK carry the contract's doc comment instead.
  if (text.includes('do not add up to the size')) return ERRORS[11];
  if (text.includes('further than this fund can plausibly move')) return ERRORS[16];
  if (text.includes('too far from one dollar')) return ERRORS[17];
  if (text.includes('could never trade')) return ERRORS[19];
  const own = Object.values(ERRORS).find((m) => text.includes(m));
  if (own) return own;
  return text.length > 220 ? text.slice(0, 220) + '...' : text;
}

const unwrap = (r: any) => (r && typeof r.unwrap === 'function' ? r.unwrap() : r);

async function read(contractId: string, method: string, args: xdr.ScVal[] = [], rpcUrl = dep.rpcUrl, passphrase = dep.networkPassphrase) {
  const s = rpcUrl === dep.rpcUrl ? server : new rpc.Server(rpcUrl);
  const tx = new TransactionBuilder(new Account(READER, '0'), { fee: '100', networkPassphrase: passphrase })
    .addOperation(new Contract(contractId).call(method, ...args)).setTimeout(30).build();
  const sim = await s.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return scValToNative(sim.result!.retval);
}

const addr = (a: string) => new Address(a).toScVal();
const u64 = (v: bigint) => nativeToScVal(v, { type: "u64" });

export const getBook = (fund: string): Promise<Bid[]> => read(dep.window, 'book', [addr(fund)]);
export const getFund = (fund: string): Promise<FundState> => read(dep.window, 'fund', [addr(fund)]);
export const getNav = (fund: string): Promise<PriceData> => read(dep.window, 'nav', [addr(fund)]);
export const getBid = (id: bigint): Promise<Bid> => read(dep.window, 'bid', [u64(id)]);
export const getNextBid = (): Promise<bigint> => read(dep.window, 'next_bid');

export async function balance(token: string, who: string): Promise<bigint> {
  try { return BigInt(await read(token, 'balance', [addr(who)])); } catch { return 0n; }
}
export async function approved(token: string, who: string): Promise<boolean> {
  try { return Boolean(await read(token, 'authorized', [addr(who)])); } catch { return false; }
}

/** The raw oracle price, even when the window would refuse it. */
export async function mirrorPrice(fund: string): Promise<PriceData | null> {
  const asset = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Stellar'), addr(fund)]);
  return read(dep.navMirror, 'lastprice', [asset]);
}
export async function usdcPrice(): Promise<PriceData | null> {
  const asset = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol('USDC')]);
  return read(dep.cashOracle, 'lastprice', [asset]);
}

/** RedStone's live price on Stellar mainnet, read straight from its contract. */
export async function redstoneMainnet(feed: string): Promise<PriceData | null> {
  const asset = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Stellar'), addr(feed)]);
  return read(REDSTONE_SEP40, 'lastprice', [asset], MAINNET_RPC, Networks.PUBLIC);
}

export async function quote(seller: string, fund: string, shares: bigint): Promise<Receipt> {
  const c = await windowClient();
  return unwrap((await c.quote({ seller, fund, shares } as any)).result);
}

export async function myBids(who: string): Promise<Bid[]> {
  const next = Number(await getNextBid());
  const ids = Array.from({ length: Math.min(next - 1, 150) }, (_, i) => BigInt(next - 1 - i));
  const all = await Promise.all(ids.map((id) => getBid(id).catch(() => null)));
  return all.filter((b): b is Bid => !!b && b.buyer === who);
}

// ---- writes -------------------------------------------------------------

/** Clients are built at runtime from the contract's on-chain spec, so methods
 *  are looked up by name. */
type Dynamic = contract.Client & Record<string, (args: object) => Promise<any>>;
const clients = new Map<string, Promise<Dynamic>>();
function windowClient(signer?: Signer) { return clientFor(dep.window, signer); }
function clientFor(id: string, signer?: Signer) {
  const key = `${id}:${signer?.address ?? ''}`;
  if (!clients.has(key)) {
    clients.set(key, contract.Client.from({
      contractId: id,
      rpcUrl: dep.rpcUrl,
      networkPassphrase: dep.networkPassphrase,
      publicKey: signer?.address,
      signTransaction: signer
        ? async (x: string) => ({ signedTxXdr: await signer.sign(x), signerAddress: signer.address })
        : undefined,
    }) as Promise<Dynamic>);
  }
  return clients.get(key)!;
}

async function send(tx: any): Promise<{ hash: string; result: any }> {
  const sent = await tx.signAndSend();
  const hash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? '';
  return { hash, result: unwrap(sent.result) };
}

export async function sell(signer: Signer, fund: string, shares: bigint, minCash: bigint) {
  const c = await windowClient(signer);
  return send(await c.sell({ seller: signer.address, fund, shares, min_cash: minCash } as any));
}

export async function placeBid(signer: Signer, fund: string, cash: bigint, discountBps: number, maxNav: bigint, days: number) {
  const c = await windowClient(signer);
  const expires = BigInt(Math.floor(Date.now() / 1000) + days * 86_400);
  return send(await c.place_bid({ buyer: signer.address, fund, cash, discount_bps: discountBps, max_nav: maxNav, expires_at: expires } as any));
}

export async function cancelBid(signer: Signer, id: bigint) {
  const c = await windowClient(signer);
  return send(await c.cancel_bid({ id } as any));
}

export async function setOwnFreeze(signer: Signer, fund: string, frozen: boolean) {
  const c = await clientFor(dep.demoIssuer, signer);
  return send(await c.set_own_freeze({ investor: signer.address, fund, frozen } as any));
}

export async function onboard(signer: Signer) {
  const c = await clientFor(dep.demoIssuer, signer);
  return send(await c.onboard({ investor: signer.address } as any));
}

/** Classic trustlines for the dollar and each fund, skipping the ones that
 *  already exist. Returns false when nothing was needed. */
export async function ensureTrustlines(signer: Signer): Promise<boolean> {
  const acc = await horizon.loadAccount(signer.address);
  const have = new Set(acc.balances.map((b: any) => `${b.asset_code}:${b.asset_issuer}`));
  const wanted = [new Asset(dep.cash.code, dep.cash.issuer), ...dep.funds.map((f: Fund) => new Asset(f.code, dep.issuer))]
    .filter((a) => !have.has(`${a.getCode()}:${a.getIssuer()}`));
  if (wanted.length === 0) return false;
  const b = new TransactionBuilder(acc, { fee: BASE_FEE, networkPassphrase: dep.networkPassphrase });
  wanted.forEach((asset) => b.addOperation(Operation.changeTrust({ asset })));
  const signed = await signer.sign(b.setTimeout(120).build().toXDR());
  await horizon.submitTransaction(TransactionBuilder.fromXDR(signed, dep.networkPassphrase));
  return true;
}

export async function accountExists(address: string) {
  try { await horizon.loadAccount(address); return true; } catch { return false; }
}

export async function friendbot(address: string) {
  const r = await fetch(`https://friendbot.stellar.org?addr=${address}`);
  if (!r.ok && !(await r.text()).includes('createAccountAlreadyExist')) throw new Error('Friendbot could not fund the account.');
}

// ---- signers ------------------------------------------------------------

const DEMO_KEY = 'sameday.demo-secret';

/** A throwaway testnet key kept in this browser. Never use it on mainnet. */
export function demoSigner(create = false): Signer | null {
  let secret = localStorage.getItem(DEMO_KEY);
  if (!secret && create) {
    secret = Keypair.random().secret();
    localStorage.setItem(DEMO_KEY, secret);
  }
  if (!secret) return null;
  const kp = Keypair.fromSecret(secret);
  return {
    address: kp.publicKey(),
    kind: 'demo',
    sign: async (x) => {
      const tx = TransactionBuilder.fromXDR(x, dep.networkPassphrase);
      tx.sign(kp);
      return tx.toXDR();
    },
  };
}
export const forgetDemo = () => localStorage.removeItem(DEMO_KEY);

export async function walletSigner(): Promise<Signer> {
  const { StellarWalletsKit } = await import('@creit.tech/stellar-wallets-kit/sdk');
  const { defaultModules } = await import('@creit.tech/stellar-wallets-kit/modules/utils');
  const { Networks: KitNetworks } = await import('@creit.tech/stellar-wallets-kit/types');
  StellarWalletsKit.init({ modules: defaultModules(), network: KitNetworks.TESTNET } as any);
  const { address } = await StellarWalletsKit.authModal();
  return {
    address,
    kind: 'wallet',
    sign: async (x) => (await StellarWalletsKit.signTransaction(x, { networkPassphrase: dep.networkPassphrase, address })).signedTxXdr,
  };
}
