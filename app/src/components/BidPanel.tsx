import { useState } from 'react';
import type { Fund } from '../lib/config.ts';
import { cancelBid, explain, placeBid, type Signer } from '../lib/chain.ts';
import type { Holdings, Market } from '../lib/hooks.ts';
import { formatAmount, formatNav, formatPct, impliedYearlyYield, parseAmount } from '../lib/math.ts';
import { TxResult, type Outcome } from './TxResult.tsx';

const CHIPS = [5, 10, 20, 50];

export function BidPanel({ fund, market, signer, holdings, onDone }: {
  fund: Fund; market: Market | null; signer: Signer | null; holdings: Holdings | null; onDone: () => void;
}) {
  const [cashText, setCashText] = useState('1000');
  const [bps, setBps] = useState(12);
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const cash = parseAmount(cashText);
  const nav = market?.nav?.price ?? market?.raw?.price ?? 0n;
  const net = nav ? (nav * BigInt(10_000 - bps)) / 10_000n : 0n;
  const approved = holdings?.funds[fund.code]?.approved ?? false;
  const frozen = !approved && (holdings?.funds[fund.code]?.shares ?? 0n) > 0n;
  const mine = (holdings?.bids ?? []).filter((b) => b.fund === fund.contract);
  const yieldPa = impliedYearlyYield(bps, fund.redemptionDays);

  async function submit() {
    if (!signer || !cash || !nav) return;
    setBusy(true); setOutcome(null);
    try {
      // Accept NAV up to 1% above today's, so a bad price cannot overcharge.
      const maxNav = (nav * 101n) / 100n;
      const { hash, result } = await placeBid(signer, fund.contract, cash, bps, maxNav, days);
      setOutcome({ kind: 'ok', title: `Bid #${result} placed: ${formatAmount(cash)} tUSD at ${bps} bps under NAV`, hash });
      onDone();
    } catch (e) {
      setOutcome({ kind: 'error', message: explain(e) });
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: bigint) {
    if (!signer) return;
    setBusy(true); setOutcome(null);
    try {
      const { hash, result } = await cancelBid(signer, id);
      setOutcome({ kind: 'ok', title: `Bid #${id} cancelled, ${formatAmount(result)} tUSD returned`, hash });
      onDone();
    } catch (e) {
      setOutcome({ kind: 'error', message: explain(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel">
      <p className="muted small">
        Buyers must be approved by the issuer, like any holder of the fund. Your dollars stay in the contract until a
        seller fills the bid, and you can take back what is unspent at any time.
      </p>
      <label className="field">
        <span>Dollars to commit</span>
        <div className="input-row">
          <input inputMode="decimal" value={cashText} onChange={(e) => setCashText(e.target.value)} aria-invalid={!cash} />
          <span className="unit">tUSD</span>
        </div>
        {signer && <small>Available {formatAmount(holdings?.cash ?? 0n)} tUSD. Minimum 100.</small>}
      </label>
      <div className="field">
        <span>Discount to NAV</span>
        <div className="chips">
          {CHIPS.map((c) => <button key={c} className="chip" aria-pressed={bps === c} onClick={() => setBps(c)}>{c} bps</button>)}
          <input className="chip-input" type="number" min={0} max={2000} value={bps} onChange={(e) => setBps(Math.max(0, Math.min(2000, Number(e.target.value) || 0)))} aria-label="Discount in bps" />
        </div>
      </div>
      <div className="field">
        <span>Bid lasts</span>
        <div className="chips">
          {[7, 30, 90].map((d) => <button key={d} className="chip" aria-pressed={days === d} onClick={() => setDays(d)}>{d} days</button>)}
        </div>
      </div>
      <div className="quote">
        <dl>
          <div><dt>You pay per share</dt><dd className="mono">{nav ? formatNav(net) : '...'}</dd></div>
          <div><dt>Buys about</dt><dd className="mono">{cash && net ? formatAmount((cash * 10n ** 8n) / net) : '...'} {fund.code}</dd></div>
          <div><dt>Yearly return if you redeem in {fund.redemptionDays} day{fund.redemptionDays === 1 ? '' : 's'}</dt><dd className="mono">{formatPct(yieldPa)}</dd></div>
        </dl>
      </div>
      {signer && !approved && <div className="note warn">{frozen ? `The issuer has frozen this account for ${fund.code}. Open bids are skipped, and you can still cancel them.` : `This account is not approved for ${fund.code}. Use "Get test assets" in the account panel.`}</div>}
      <button className="btn primary wide" disabled={!signer || !cash || !approved || busy} onClick={submit}>
        {!signer ? 'Open a demo account or connect a wallet to bid' : busy ? 'Working...' : `Place bid at ${bps} bps`}
      </button>
      <TxResult outcome={outcome} />

      {mine.length > 0 && (
        <div className="mine">
          <h3>Your bids on {fund.code}</h3>
          <table className="fills">
            <thead><tr><th>#</th><th>Discount</th><th>Unspent</th><th>Bought</th><th /></tr></thead>
            <tbody>
              {mine.map((b) => (
                <tr key={String(b.id)}>
                  <td className="mono">{String(b.id)}</td>
                  <td className="mono">{b.discount_bps} bps</td>
                  <td className="mono">{formatAmount(b.cash)}</td>
                  <td className="mono">{formatAmount(b.bought)}</td>
                  <td><button className="link" disabled={busy} onClick={() => cancel(b.id)}>Cancel</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
