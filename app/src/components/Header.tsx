import type { Signer } from '../lib/chain.ts';
import { short } from '../lib/math.ts';

export function Header({ signer }: { signer: Signer | null; onSigner: (s: Signer | null) => void }) {
  return (
    <header className="top">
      <a className="brand" href="#">
        <img src="favicon.svg" alt="" width={28} height={28} />
        <span>Sameday</span>
      </a>
      <nav>
        <a href="#app">App</a>
        <a href="#how">How it works</a>
        <a href="https://github.com/JafetCHVDev/sameday" target="_blank" rel="noreferrer">Code</a>
      </nav>
      <div className="top-right">
        <span className="pill">Stellar testnet</span>
        {signer && <a className="pill mono" href="#account">{short(signer.address)}</a>}
      </div>
    </header>
  );
}
