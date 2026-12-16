export function HowItWorks() {
  return (
    <section className="how" id="how">
      <h2>How it works</h2>
      <div className="steps">
        <div><b>1. Buyers bid</b><p>A trading desk the issuer has approved locks dollars and names a discount to NAV, say 10 bps. For a fund that redeems in 3 days, that is about 12% a year for the desk.</p></div>
        <div><b>2. Holders sell</b><p>A holder sells any amount in one transaction. The contract walks the bids from the smallest discount up and pays the seller in the same transaction.</p></div>
        <div><b>3. The issuer stays in control</b><p>Shares go straight from seller to buyer. The contract only ever holds dollars, so the issuer never has to approve it, and approval, freeze and clawback keep working on every trade.</p></div>
        <div><b>4. Bad prices stop trading</b><p>Every sale checks the RedStone NAV: it must be recent, not dated in the future, and within a daily band of the last accepted price. The dollar must be on its peg.</p></div>
      </div>
      <div className="limits">
        <h3>What this demo is and is not</h3>
        <ul>
          <li>It runs on Stellar testnet. tUSDY and tJTRSY are test assets that copy the NAV of Ondo USDY and the Janus Henderson Anemoy treasury fund from RedStone on mainnet, with RedStone's own timestamp.</li>
          <li>A demo issuer contract plays the fund issuer and approves anyone. A real issuer approves holders after its own checks, and the same contract works unchanged.</li>
          <li>Funds must be Stellar assets with a contract interface (SAC), like USDY, BENJI, USTRY or WisdomTree funds. Contract tokens with their own transfer rules, such as Spiko's, would need an adapter.</li>
          <li>The admin can list and pause funds. It cannot touch bids, and there is no upgrade function. The fee is fixed at 0.05% when the contract is created.</li>
        </ul>
      </div>
    </section>
  );
}
