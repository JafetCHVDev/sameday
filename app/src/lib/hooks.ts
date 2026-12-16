import { useCallback, useEffect, useRef, useState } from 'react';
import { dep, type Fund } from './config.ts';
import {
  approved, balance, explain, getBook, getFund, getNav, mirrorPrice, myBids, redstoneMainnet, usdcPrice,
  type Bid, type FundState, type PriceData, type Signer,
} from './chain.ts';

/** Re-runs `load` every `ms` and on demand. Keeps the last good value. */
export function usePoll<T>(load: () => Promise<T>, deps: unknown[], ms = 15_000) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const live = useRef(true);
  const run = useCallback(async () => {
    try {
      const v = await load();
      if (live.current) { setData(v); setError(null); }
    } catch (e) {
      if (live.current) setError(explain(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    live.current = true;
    setData(null);
    run();
    const t = setInterval(run, ms);
    return () => { live.current = false; clearInterval(t); };
  }, [run, ms]);
  return { data, error, refresh: run };
}

export type Market = {
  book: Bid[];
  state: FundState;
  /** What the oracle says, accepted or not. */
  raw: PriceData | null;
  /** The price a sale would use, or why sales are stopped. */
  nav: PriceData | null;
  navError: string | null;
  usdc: PriceData | null;
  windowShares: bigint;
};

export function useMarket(fund: Fund) {
  return usePoll<Market>(async () => {
    const [book, state, raw, usdc, windowShares, nav] = await Promise.all([
      getBook(fund.contract), getFund(fund.contract), mirrorPrice(fund.contract), usdcPrice(),
      balance(fund.contract, dep.window),
      getNav(fund.contract).then((v) => ({ v, e: null as string | null }), (e) => ({ v: null, e: explain(e) })),
    ]);
    return { book, state, raw, usdc, windowShares, nav: nav.v, navError: nav.e };
  }, [fund.contract]);
}

export function useMainnetNavs() {
  return usePoll(async () => {
    const out: Record<string, PriceData | null> = {};
    await Promise.all(dep.funds.map(async (f) => { out[f.code] = await redstoneMainnet(f.mainnetFeed).catch(() => null); }));
    return out;
  }, [], 60_000);
}

export type Holdings = {
  cash: bigint;
  funds: Record<string, { shares: bigint; approved: boolean }>;
  bids: Bid[];
};

export function useHoldings(signer: Signer | null) {
  return usePoll<Holdings | null>(async () => {
    if (!signer) return null;
    const who = signer.address;
    const [cash, bids, ...funds] = await Promise.all([
      balance(dep.cash.contract, who),
      myBids(who),
      ...dep.funds.map(async (f) => [f.code, { shares: await balance(f.contract, who), approved: await approved(f.contract, who) }] as const),
    ]);
    return { cash, bids, funds: Object.fromEntries(funds as any) };
  }, [signer?.address], 20_000);
}
