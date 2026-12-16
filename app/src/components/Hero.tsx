import { dep } from '../lib/config.ts';
import type { PriceData } from '../lib/chain.ts';
import { ageText, formatNav } from '../lib/math.ts';

export function Hero({ mainnet }: { mainnet: Record<string, PriceData | null> | null }) {
  const now = Date.now() / 1000;
  return (
    <section className="hero">
      <div className="hero-text">
        <h1>Sell a tokenized fund today.<br />Get dollars today.</h1>
        <p className="lead">
          Tokenized treasury funds on Stellar pay redemptions in one to three days, and most of them have no
          on-chain market at all. On Sameday, buyers the issuer has approved lock dollars and quote a small
          discount to NAV. A holder sells into the best of those bids in one transaction.
        </p>
        <div className="hero-actions">
          <a className="btn primary" href="#app">Try it on testnet</a>
          <a className="btn ghost" href="#how">How it works</a>
        </div>
      </div>
      <div className="hero-facts">
        <div className="fact">
          <strong>83%</strong>
          <span>of tokenized asset value on Stellar had no on-chain market for a $100K sale.</span>
          <cite>RedStone Research, October 2026</cite>
        </div>
        <div className="fact">
          <strong>About 10%</strong>
          <span>lost selling $100K of USDY through the DEX, the one big fund that has a pool.</span>
          <cite>RedStone Research, October 2026</cite>
        </div>
        <div className="fact live">
          <span className="label"><i className="dot" /> Live NAV, RedStone on Stellar mainnet</span>
          {dep.funds.map((f) => {
            const p = mainnet?.[f.code];
            return (
              <div className="live-row" key={f.code}>
                <span>{f.mirrors}</span>
                <span className="mono">{p ? formatNav(p.price) : '...'}</span>
                <span className="muted">{p ? ageText(now - Number(p.timestamp)) : ''}</span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
