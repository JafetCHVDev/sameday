import { dep, EXPLORER, type Fund } from '../lib/config.ts';
import type { Market } from '../lib/hooks.ts';
import { guardChecks, type Check } from '../lib/guard.ts';

export function Guard({ fund, market, error }: { fund: Fund; market: Market | null; error: string | null }) {
  const rows: Check[] = market
    ? guardChecks({
      now: Date.now() / 1000, fundCode: fund.code, feedName: fund.mirrors, state: market.state,
      raw: market.raw, usdc: market.usdc, windowShares: market.windowShares,
    })
    : [];
  const open = market && !market.navError && rows.every((r) => r.ok);
  return (
    <div className="card guard">
      <div className="card-head">
        <h2>Price guard</h2>
        <span className={`status ${market ? (open ? 'on' : 'off') : ''}`}>{market ? (open ? 'Sales open' : 'Sales stopped') : 'Loading'}</span>
      </div>
      <p className="muted small">The contract runs these checks on every sale. If any fails, nothing trades.</p>
      <ul>
        {rows.map((r) => (
          <li key={r.label} className={r.ok ? 'ok' : 'bad'}>
            <span className="tick" aria-hidden>{r.ok ? '✓' : '!'}</span>
            <div><b>{r.label}</b><small>{r.detail}</small></div>
          </li>
        ))}
      </ul>
      {market?.navError && <div className="note warn">{market.navError}</div>}
      {error && <div className="note warn">{error}</div>}
      <a className="small" href={`${EXPLORER}/contract/${dep.window}`} target="_blank" rel="noreferrer">Window contract on Stellar Expert</a>
    </div>
  );
}
