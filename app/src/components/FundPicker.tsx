import { dep } from '../lib/config.ts';
import type { PriceData } from '../lib/chain.ts';
import { formatNav } from '../lib/math.ts';

export function FundPicker({ value, onChange, mainnet }: {
  value: string; onChange: (code: string) => void; mainnet: Record<string, PriceData | null> | null;
}) {
  return (
    <div className="funds" role="radiogroup" aria-label="Fund">
      {dep.funds.map((f) => (
        <button key={f.code} role="radio" aria-checked={value === f.code} className="fund" onClick={() => onChange(f.code)}>
          <span className="fund-code">{f.code}</span>
          <span className="fund-name">Mirrors {f.mirrors} ({f.issuer})</span>
          <span className="fund-meta">
            <span>NAV <b className="mono">{mainnet?.[f.code] ? formatNav(mainnet[f.code]!.price) : '...'}</b></span>
            <span>Redemption {f.redemptionDays === 1 ? '1 day' : `${f.redemptionDays} days`}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
