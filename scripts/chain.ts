// Small helpers shared by the scripts: load the deployment, build typed
// contract clients and send signed transactions.
import { readFileSync } from 'node:fs';
import { contract, Keypair, rpc, Networks, TransactionBuilder, Account, Contract, scValToNative, xdr } from '@stellar/stellar-sdk';

export const dep = JSON.parse(readFileSync(new URL('../deployments/testnet.json', import.meta.url), 'utf8'));
export const server = new rpc.Server(dep.rpcUrl);

export function client(contractId: string, signer?: Keypair) {
  return contract.Client.from({
    contractId,
    rpcUrl: dep.rpcUrl,
    networkPassphrase: dep.networkPassphrase,
    publicKey: signer?.publicKey(),
    signTransaction: signer ? contract.basicNodeSigner(signer, dep.networkPassphrase).signTransaction : undefined,
  });
}

/** Read-only call against any network, without an account. */
export async function view(rpcUrl: string, passphrase: string, id: string, method: string, ...args: xdr.ScVal[]) {
  const s = new rpc.Server(rpcUrl);
  const src = new Account('GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7', '0');
  const tx = new TransactionBuilder(src, { fee: '100', networkPassphrase: passphrase })
    .addOperation(new Contract(id).call(method, ...args)).setTimeout(30).build();
  const sim = await s.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${method}: ${sim.error}`);
  return scValToNative(sim.result!.retval);
}

export const MAINNET = { rpcUrl: 'https://mainnet.sorobanrpc.com', passphrase: Networks.PUBLIC };
export const REDSTONE_SEP40 = 'CBMGLKUQZVSAIL5CPDDAWSUY7MAKXISHMOZEVLMBUWBMFGHRJSR4WYRF';

export async function friendbot(address: string) {
  const r = await fetch(`https://friendbot.stellar.org?addr=${address}`);
  if (!r.ok && !(await r.text()).includes('createAccountAlreadyExist')) throw new Error(`friendbot ${r.status}`);
}

/** A new funded testnet account with trustlines to the demo assets, approved
 *  and funded by the demo issuer: what the app's "demo account" button does. */
export async function newInvestor(): Promise<Keypair> {
  const { Asset, Operation, BASE_FEE } = await import('@stellar/stellar-sdk');
  const kp = Keypair.random();
  await friendbot(kp.publicKey());
  const horizon = new (await import('@stellar/stellar-sdk')).Horizon.Server('https://horizon-testnet.stellar.org');
  const acc = await horizon.loadAccount(kp.publicKey());
  const b = new TransactionBuilder(acc, { fee: BASE_FEE, networkPassphrase: dep.networkPassphrase });
  b.addOperation(Operation.changeTrust({ asset: new Asset(dep.cash.code, dep.cash.issuer) }));
  for (const f of dep.funds) b.addOperation(Operation.changeTrust({ asset: new Asset(f.code, dep.issuer) }));
  const tx = b.setTimeout(60).build();
  tx.sign(kp);
  await horizon.submitTransaction(tx);
  const onboard = await (await client(dep.demoIssuer, kp)).onboard({ investor: kp.publicKey() } as any);
  await onboard.signAndSend();
  return kp;
}

export const UNIT = 10_000_000n;
export const usd = (v: bigint) => (Number(v) / 1e7).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
