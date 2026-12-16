import { useState } from 'react';
import { dep, EXPLORER } from '../lib/config.ts';
import {
  accountExists, demoSigner, ensureTrustlines, explain, forgetDemo, friendbot, onboard, setOwnFreeze, walletSigner,
  type Signer,
} from '../lib/chain.ts';
import type { Holdings } from '../lib/hooks.ts';
import { formatAmount, short } from '../lib/math.ts';

export function AccountCard({ signer, onSigner, holdings, onChange }: {
  signer: Signer | null; onSigner: (s: Signer | null) => void; holdings: Holdings | null; onChange: () => void;
}) {
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function prepare(s: Signer) {
    setError(null);
    try {
      if (!(await accountExists(s.address))) { setStep('Funding the account with test XLM'); await friendbot(s.address); }
      setStep('Adding trustlines for tUSD and the funds');
      await ensureTrustlines(s);
      setStep('Issuer approves you and sends test assets');
      await onboard(s).catch((e) => { if (!String(e).includes('#1)')) throw e; });
      setStep(null);
      onChange();
    } catch (e) {
      setStep(null);
      setError(explain(e));
    }
  }

  async function demo() {
    const s = demoSigner(true)!;
    onSigner(s);
    await prepare(s);
  }

  async function wallet() {
    setError(null);
    try {
      const s = await walletSigner();
      onSigner(s);
    } catch (e) {
      setError(explain(e));
    }
  }

  async function freeze(code: string, frozen: boolean) {
    if (!signer) return;
    const f = dep.funds.find((x) => x.code === code)!;
    setStep(frozen ? `Issuer freezes your ${code}` : `Issuer unfreezes your ${code}`);
    try { await setOwnFreeze(signer, f.contract, frozen); onChange(); } catch (e) { setError(explain(e)); }
    setStep(null);
  }

  if (!signer) {
    return (
      <div className="card" id="account">
        <h2>Start</h2>
        <p className="muted small">A demo account is a throwaway testnet key kept in this browser. One click sets it up and the demo issuer approves it and sends test funds.</p>
        <button className="btn primary wide" onClick={demo}>Open a demo account</button>
        <button className="btn ghost wide" onClick={wallet}>Connect a Stellar wallet</button>
        {error && <div className="note error">{error}</div>}
      </div>
    );
  }

  const needsSetup = holdings && dep.funds.some((f) => !holdings.funds[f.code]?.approved && (holdings.funds[f.code]?.shares ?? 0n) === 0n);
  return (
    <div className="card" id="account">
      <div className="card-head">
        <h2>{signer.kind === 'demo' ? 'Demo account' : 'Wallet'}</h2>
        <a className="mono small" href={`${EXPLORER}/account/${signer.address}`} target="_blank" rel="noreferrer">{short(signer.address)}</a>
      </div>
      {step && <div className="note">{step}...</div>}
      {holdings && (
        <table className="balances">
          <tbody>
            <tr><td>tUSD</td><td className="mono">{formatAmount(holdings.cash)}</td><td /></tr>
            {dep.funds.map((f) => {
              const h = holdings.funds[f.code];
              return (
                <tr key={f.code}>
                  <td>{f.code}</td>
                  <td className="mono">{formatAmount(h?.shares ?? 0n)}</td>
                  <td>
                    <span className={`tag ${h?.approved ? 'ok' : 'bad'}`}>{h?.approved ? 'Approved' : 'Not approved'}</span>
                    {(h?.approved || (h?.shares ?? 0n) > 0n) && (
                      <button className="link" disabled={!!step} onClick={() => freeze(f.code, !!h?.approved)}>
                        {h?.approved ? 'Freeze' : 'Unfreeze'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="muted small">"Freeze" plays the issuer: a frozen buyer's bids are skipped and a frozen seller cannot sell.</p>
      {needsSetup && <button className="btn primary wide" disabled={!!step} onClick={() => prepare(signer)}>Get test assets</button>}
      {!needsSetup && <button className="btn ghost wide" disabled={!!step} onClick={() => prepare(signer)}>Top up test assets (once a day)</button>}
      <button className="link small" onClick={() => { if (signer.kind === 'demo') forgetDemo(); onSigner(null); }}>
        {signer.kind === 'demo' ? 'Forget this demo account' : 'Disconnect'}
      </button>
      {error && <div className="note error">{error}</div>}
    </div>
  );
}
