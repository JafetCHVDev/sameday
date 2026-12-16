import { dep, EXPLORER } from '../lib/config.ts';

export function Footer() {
  return (
    <footer>
      <div>
        <b>Sameday</b> on Stellar testnet. Built for Stellar Hacks: Full Orbit.
      </div>
      <div className="muted small">
        Fund NAVs: RedStone on Stellar mainnet, copied to testnet. Dollar peg: Reflector testnet oracle.
        Contracts: <a href={`${EXPLORER}/contract/${dep.window}`} target="_blank" rel="noreferrer">window</a>,{' '}
        <a href={`${EXPLORER}/contract/${dep.navMirror}`} target="_blank" rel="noreferrer">NAV mirror</a>,{' '}
        <a href={`${EXPLORER}/contract/${dep.demoIssuer}`} target="_blank" rel="noreferrer">demo issuer</a>.
        Test assets only. Nothing here is investment advice.
      </div>
    </footer>
  );
}
