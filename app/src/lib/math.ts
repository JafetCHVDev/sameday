// Pure number handling shared by the UI and its tests. Amounts are bigint in
// 7-decimal base units, the same as on chain.
export const UNIT = 10_000_000n;
export const BPS = 10_000n;

/** "1,234.5" -> 12345000000n. Returns null for anything that is not a plain
 *  positive amount with at most 7 decimals. */
export function parseAmount(text: string): bigint | null {
  const clean = text.replace(/,/g, '').trim();
  if (!/^\d+(\.\d{0,7})?$/.test(clean)) return null;
  const [whole, frac = ''] = clean.split('.');
  const value = BigInt(whole) * UNIT + BigInt(frac.padEnd(7, '0'));
  return value > 0n ? value : null;
}

export function formatAmount(value: bigint, digits = 2): string {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const whole = abs / UNIT;
  const frac = (abs % UNIT).toString().padStart(7, '0').slice(0, digits);
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${grouped}${digits > 0 ? '.' + frac : ''}`;
}

export function formatNav(price: bigint, decimals = 8): string {
  return (Number(price) / 10 ** decimals).toFixed(6);
}

/** Cash for `shares` at `discountBps` under `nav`, rounded down like the
 *  contract does. */
export function cashFor(shares: bigint, nav: bigint, discountBps: number, oracleDecimals = 8): bigint {
  return (shares * nav * (BPS - BigInt(discountBps))) / (10n ** BigInt(oracleDecimals) * BPS);
}

/** Yearly return a buyer earns if it bids `discountBps` under NAV and waits
 *  `days` for the issuer to redeem. Simple, not compounded. */
export function impliedYearlyYield(discountBps: number, days: number): number {
  if (days <= 0) return 0;
  const d = discountBps / 10_000;
  return (d / (1 - d)) * (365 / days);
}

export function formatPct(x: number, digits = 2): string {
  return `${(x * 100).toFixed(digits)}%`;
}

/** What the seller gives up versus waiting for redemption at NAV, in bps of
 *  the NAV value. */
export function costBps(shares: bigint, nav: bigint, cashAfterFee: bigint, oracleDecimals = 8): number {
  const atNav = (shares * nav) / 10n ** BigInt(oracleDecimals);
  if (atNav === 0n) return 0;
  return Number(((atNav - cashAfterFee) * 1_000_000n) / atNav) / 100;
}

export function ageText(seconds: number): string {
  if (seconds < 90) return `${Math.max(0, Math.round(seconds))} s ago`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min ago`;
  return `${(seconds / 3600).toFixed(1)} h ago`;
}

export const short = (a: string) => (a.length > 12 ? `${a.slice(0, 4)}...${a.slice(-4)}` : a);
