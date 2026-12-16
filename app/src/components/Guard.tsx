import { dep, EXPLORER, type Fund } from '../lib/config.ts';
import type { Market } from '../lib/hooks.ts';
import { ageText, formatAmount, formatNav } from '../lib/math.ts';

type Row = { ok: boolean | null; label: string; detail: string };

export function Guard({ fund, market, error }: { fund: Fund; market: Market | null; error: string | null }) {
  const now = Date.now() / 1000;
  const rows: Row[] = [];
  if (market) {
    const s = market.state;
    const raw = market.raw;
    const age = raw ? now - Number(raw.timestamp) : Infinity;
    const maxAge = Number(s.settings.max_age_secs);
    rows.push({
      ok: raw ? age <= maxAge : false,
      label: 'NAV is recent',
      detail: raw ? `RedStone ${fund.mirrors} price from ${ageText(age)}. Limit ${Math.round(maxAge / 3600)} h.` : 'No price.',
    });
    if (raw) {
      const ref = s.reference.price;
      const moved = Math.abs(Number(raw.price - ref)) / Number(ref) * 10_000;
      const days = 1 + Math.min(9, Math.floor((Number(raw.timestamp) - Number(s.reference.at)) / 86_400));
      const band = s.settings.max_move_bps * days;
      rows.push({
        ok: moved <= band,
        label: 'NAV has not jumped',
        detail: `${moved.toFixed(1)} bps from the reference ${formatNav(ref)}. Allowed ${band} bps.`,
      });
    }
    const usdc = market.usdc;
    const peg = usdc ? Number(usdc.price) / 1e14 : 0;
    rows.push({
      ok: usdc ? Math.abs(peg - 1) <= 0.005 && now - Number(usdc.timestamp) <= 3600 : false,
      label: 'The dollar is on its peg',
      detail: usdc ? `Reflector USDC ${peg.toFixed(4)}, ${ageText(now - Number(usdc.timestamp))}.` : 'No price.',
    });
    rows.push({
      ok: market.windowShares === 0n,
      label: 'Contract holds no fund shares',
      detail: `${formatAmount(market.windowShares)} ${fund.code}. Shares go seller to buyer, so the issuer never approves the contract.`,
    });
    rows.push({ ok: !s.paused, label: 'Fund is open', detail: s.paused ? 'Paused by the admin.' : 'Not paused.' });
  }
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
