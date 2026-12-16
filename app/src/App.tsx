import { useState } from 'react';
import { dep } from './lib/config.ts';
import { demoSigner, type Signer } from './lib/chain.ts';
import { useHoldings, useMainnetNavs, useMarket } from './lib/hooks.ts';
import { Header } from './components/Header.tsx';
import { Hero } from './components/Hero.tsx';
import { FundPicker } from './components/FundPicker.tsx';
import { SellPanel } from './components/SellPanel.tsx';
import { BidPanel } from './components/BidPanel.tsx';
import { Book } from './components/Book.tsx';
import { Guard } from './components/Guard.tsx';
import { AccountCard } from './components/AccountCard.tsx';
import { HowItWorks } from './components/HowItWorks.tsx';
import { Footer } from './components/Footer.tsx';

export function App() {
  const [signer, setSigner] = useState<Signer | null>(() => demoSigner());
  const [fundCode, setFundCode] = useState(dep.funds[0].code);
  const [tab, setTab] = useState<'sell' | 'buy'>('sell');
  const fund = dep.funds.find((f) => f.code === fundCode)!;
  const market = useMarket(fund);
  const holdings = useHoldings(signer);
  const mainnet = useMainnetNavs();
  const refresh = () => { market.refresh(); holdings.refresh(); };

  return (
    <>
      <Header signer={signer} onSigner={setSigner} />
      <main>
        <Hero mainnet={mainnet.data} />
        <section className="desk" id="app">
          <div className="desk-main">
            <FundPicker value={fundCode} onChange={setFundCode} mainnet={mainnet.data} />
            <div className="card">
              <div className="tabs" role="tablist">
                <button role="tab" aria-selected={tab === 'sell'} onClick={() => setTab('sell')}>Sell for cash</button>
                <button role="tab" aria-selected={tab === 'buy'} onClick={() => setTab('buy')}>Bid as a buyer</button>
              </div>
              {tab === 'sell'
                ? <SellPanel fund={fund} market={market.data} signer={signer} holdings={holdings.data} onDone={refresh} />
                : <BidPanel fund={fund} market={market.data} signer={signer} holdings={holdings.data} onDone={refresh} />}
            </div>
            <Book fund={fund} market={market.data} me={signer?.address} />
          </div>
          <aside className="desk-side">
            <AccountCard signer={signer} onSigner={setSigner} holdings={holdings.data} onChange={refresh} />
            <Guard fund={fund} market={market.data} error={market.error} />
          </aside>
        </section>
        <HowItWorks />
      </main>
      <Footer />
    </>
  );
}
