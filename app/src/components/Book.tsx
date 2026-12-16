import type { Fund } from '../lib/config.ts';
import type { Market } from '../lib/hooks.ts';
import { formatAmount, formatNav, formatPct, impliedYearlyYield, short } from '../lib/math.ts';

export function Book({ fund, market, me }: { fund: Fund; market: Market | null; me?: string }) {
  const now = Date.now() / 1000;
  const live = (market?.book ?? []).filter((b) => Number(b.expires_at) > now);
  const nav = market?.nav?.price ?? market?.raw?.price;
  const max = live.reduce((m, b) => (b.cash > m ? b.cash : m), 1n);
  const total = live.reduce((s, b) => s + b.cash, 0n);
  return (
    <div className="card">
      <div className="card-head">
        <h2>Bids for {fund.code}</h2>
        <span className="muted">{formatAmount(total, 0)} tUSD waiting, best price first</span>
      </div>
      {live.length === 0 ? <p className="muted">No bids yet. Be the first buyer.</p> : (
        <table className="book">
          <thead><tr><th>Discount</th><th>Price</th><th>Dollars</th><th>Buyer yield</th><th>Buyer</th></tr></thead>
          <tbody>
            {live.map((b) => (
              <tr key={String(b.id)} className={b.buyer === me ? 'me' : ''}>
                <td className="mono">{b.discount_bps} bps</td>
                <td className="mono">{nav ? formatNav((nav * BigInt(10_000 - b.discount_bps)) / 10_000n) : '...'}</td>
                <td className="mono depth"><span style={{ width: `${Number((b.cash * 100n) / max)}%` }} />{formatAmount(b.cash)}</td>
                <td className="mono">{formatPct(impliedYearlyYield(b.discount_bps, fund.redemptionDays), 1)}</td>
                <td className="mono">{b.buyer === me ? 'You' : short(b.buyer)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
