import { useEffect, useState } from 'react';
import { dep, type Fund } from '../lib/config.ts';
import { explain, quote, sell, type Receipt, type Signer } from '../lib/chain.ts';
import type { Holdings, Market } from '../lib/hooks.ts';
import { costBps, formatAmount, formatNav, parseAmount, short } from '../lib/math.ts';
import { TxResult, type Outcome } from './TxResult.tsx';

/** Quotes are re-read before sending; the seller accepts at most this much
 *  less, in bps, if the book changes in between. */
const SLIPPAGE_BPS = 10n;

export function SellPanel({ fund, market, signer, holdings, onDone }: {
  fund: Fund; market: Market | null; signer: Signer | null; holdings: Holdings | null; onDone: () => void;
}) {
  const [text, setText] = useState('100');
  const [q, setQ] = useState<Receipt | null>(null);
  const [qErr, setQErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const shares = parseAmount(text);
  const held = holdings?.funds[fund.code]?.shares ?? 0n;
  const seller = signer?.address ?? dep.admin;

  useEffect(() => {
    setQ(null); setQErr(null);
    if (!shares) return;
    let live = true;
    const t = setTimeout(() => {
      quote(seller, fund.contract, shares).then(
        (r) => live && setQ(r),
        (e) => live && setQErr(explain(e)),
      );
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [text, fund.contract, seller, market?.book.length, market?.nav?.timestamp]);

  const mine = holdings?.funds[fund.code];
  const frozen = !!mine && !mine.approved && mine.shares > 0n;
  const tooMuch = !!signer && !!shares && shares > held;
  const atNav = q ? (q.shares * q.nav) / 10n ** 8n : 0n;

  async function go() {
    if (!signer || !shares || !q) return;
    setBusy(true); setOutcome(null);
    try {
      const fresh = await quote(signer.address, fund.contract, shares);
      const min = (fresh.cash * (10_000n - SLIPPAGE_BPS)) / 10_000n;
      const { hash, result } = await sell(signer, fund.contract, shares, min);
      setOutcome({
        kind: 'ok',
        title: `Sold ${formatAmount(shares)} ${fund.code} for ${formatAmount(result.cash)} tUSD`,
        lines: [`${result.fills.length} buyer${result.fills.length === 1 ? '' : 's'} filled it at NAV ${formatNav(result.nav)}. Fee ${formatAmount(result.fee)} tUSD.`],
        hash,
      });
      onDone();
    } catch (e) {
      setOutcome({ kind: 'error', message: explain(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel">
      <label className="field">
        <span>Shares to sell</span>
        <div className="input-row">
          <input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} aria-invalid={!shares || tooMuch} />
          <span className="unit">{fund.code}</span>
          {signer && <button className="link" onClick={() => setText(formatAmount(held, 7).replace(/,/g, ''))}>Max</button>}
        </div>
        {signer && <small>You hold {formatAmount(held)} {fund.code}</small>}
      </label>

      {qErr && <div className="note warn">{qErr}</div>}
      {frozen && (
        <div className="note warn">
          The issuer has frozen this account for {fund.code}, so it cannot sell. The contract cannot override that.
        </div>
      )}
      {q && !frozen && (
        <div className="quote">
          <div className="quote-main">
            <span>You receive now</span>
            <strong className="mono">{formatAmount(q.cash)} tUSD</strong>
          </div>
          <dl>
            <div><dt>Value at NAV {formatNav(q.nav)}</dt><dd className="mono">{formatAmount(atNav)} tUSD</dd></div>
            <div><dt>Waiting for redemption instead</dt><dd>{fund.redemptionDays === 1 ? '1 business day' : `${fund.redemptionDays} business days`}</dd></div>
            <div><dt>Cost of leaving today, fee included</dt><dd className="mono">{costBps(q.shares, q.nav, q.cash).toFixed(1)} bps</dd></div>
            <div><dt>Protocol fee (0.05%)</dt><dd className="mono">{formatAmount(q.fee)} tUSD</dd></div>
          </dl>
          <table className="fills">
            <thead><tr><th>Buyer</th><th>Discount</th><th>Shares</th><th>Pays</th></tr></thead>
            <tbody>
              {q.fills.map((f) => (
                <tr key={String(f.id)}>
                  <td className="mono">{short(f.buyer)}</td>
                  <td className="mono">{f.discount_bps} bps</td>
                  <td className="mono">{formatAmount(f.shares)}</td>
                  <td className="mono">{formatAmount(f.cash)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tooMuch && <div className="note warn">You only hold {formatAmount(held)} {fund.code}.</div>}
      <button className="btn primary wide" disabled={!signer || !q || busy || tooMuch || frozen} onClick={go}>
        {!signer ? 'Open a demo account or connect a wallet to sell' : busy ? 'Selling...' : `Sell ${shares ? formatAmount(shares) : ''} ${fund.code}`}
      </button>
      <TxResult outcome={outcome} />
    </div>
  );
}
