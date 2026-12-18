// The same checks the window contract runs before a sale (contracts/window/src/guard.rs),
// written as a pure function so the UI can explain each one and tests can pin them.
import type { FundState, PriceData } from './chain.ts';
import { ageText, formatAmount, formatNav } from './math.ts';

const DAY = 86_400;
/** Mirrors MAX_BAND_DAYS in guard.rs: the band stops growing after this. */
const MAX_BAND_DAYS = 10;
/** Mirrors the deployment: Reflector USDC, 14 decimals, 50 bps, 1 h. */
const USDC_DECIMALS = 14;
const MAX_DEPEG = 0.005;
const CASH_MAX_AGE = 3600;

export type Check = { ok: boolean; label: string; detail: string };

export type GuardInput = {
  now: number;
  fundCode: string;
  feedName: string;
  state: FundState;
  raw: PriceData | null;
  usdc: PriceData | null;
  windowShares: bigint;
};

export function hours(seconds: number): string {
  const h = seconds / 3600;
  return h < 1 ? `${Math.max(1, Math.round(seconds / 60))} min` : `${h.toFixed(h < 10 ? 1 : 0)} h`;
}

/** Allowed NAV move in bps for a price published at `at`, given the reference. */
export function bandBps(state: FundState, at: number): number {
  const days = 1 + Math.min(MAX_BAND_DAYS - 1, Math.floor(Math.max(0, at - Number(state.reference.at)) / DAY));
  return state.settings.max_move_bps * days;
}

export function guardChecks(g: GuardInput): Check[] {
  const { now, state: s, raw, usdc } = g;
  const out: Check[] = [];
  const maxAge = Number(s.settings.max_age_secs);
  const limit = `${Math.round(maxAge / 3600)} h`;

  if (!raw) {
    out.push({ ok: false, label: 'NAV is recent', detail: 'No price.' });
  } else {
    const age = now - Number(raw.timestamp);
    const left = maxAge - age;
    out.push({
      ok: left >= 0,
      label: 'NAV is recent',
      detail: left >= 0
        ? `RedStone ${g.feedName} price from ${ageText(age)}. Still valid for ${hours(left)} without a new update (limit ${limit}).`
        : `RedStone has not published ${g.feedName} for ${hours(age)}, past the ${limit} limit. Sales reopen by themselves on its next update.`,
    });
    const ref = s.reference.price;
    const moved = Math.abs(Number(raw.price - ref)) / Number(ref) * 10_000;
    const band = bandBps(s, Number(raw.timestamp));
    out.push({
      ok: moved <= band,
      label: 'NAV has not jumped',
      detail: `${moved.toFixed(1)} bps from the reference ${formatNav(ref)}. Allowed ${band} bps.`,
    });
  }

  if (!usdc) {
    out.push({ ok: false, label: 'The dollar is on its peg', detail: 'No price.' });
  } else {
    const peg = Number(usdc.price) / 10 ** USDC_DECIMALS;
    const age = now - Number(usdc.timestamp);
    out.push({
      ok: Math.abs(peg - 1) <= MAX_DEPEG && age <= CASH_MAX_AGE,
      label: 'The dollar is on its peg',
      detail: `Reflector USDC ${peg.toFixed(4)}, ${ageText(age)}.`,
    });
  }

  out.push({
    ok: g.windowShares === 0n,
    label: 'Contract holds no fund shares',
    detail: `${formatAmount(g.windowShares)} ${g.fundCode}. Shares go seller to buyer, so the issuer never approves the contract.`,
  });
  out.push({ ok: !s.paused, label: 'Fund is open', detail: s.paused ? 'Paused by the admin.' : 'Not paused.' });
  return out;
}
