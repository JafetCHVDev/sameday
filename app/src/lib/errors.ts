// Contract and wallet errors, turned into sentences for the person using the
// app. Kept free of imports so the tests can load it directly.

/** Contract errors, worded for the person using the app. */
export const ERRORS: Record<number, string> = {
  1: 'Configuration rejected.',
  2: 'This fund is not listed.',
  3: 'That bid no longer exists.',
  4: 'Trading in this fund is paused.',
  5: 'Enter an amount above zero.',
  6: 'Bids start at 100 tUSD.',
  7: 'Discounts above 20% are not accepted.',
  8: 'Expiry must be in the future and within 90 days.',
  9: 'The issuer has not approved this account to hold the fund.',
  10: 'The book is full. Offer a smaller discount, or more cash at the same discount.',
  11: 'Not enough bids right now to buy that many shares.',
  12: 'The price moved and the sale would pay less than your minimum.',
  13: 'The oracle has no price for this fund.',
  14: 'The oracle price is too old, so sales are stopped.',
  15: 'The oracle price is dated in the future, so sales are stopped.',
  16: 'NAV moved more than this fund can move in a day, so sales are stopped.',
  17: 'The dollar token is off its peg, so sales are stopped.',
  18: 'Amount too large.',
  19: 'Your highest NAV is below the current NAV, so the bid could never trade.',
};

export function explain(e: unknown): string {
  const text = String((e as any)?.message ?? e);
  // Asset contract failures carry their own error numbers, so match their
  // messages before reading a code as one of ours.
  if (/trustline entry is missing|op_no_trust/i.test(text)) return 'This account has no trustline for one of the assets yet.';
  if (/balance is not sufficient|resulting balance is not within/i.test(text)) return 'Not enough balance for that amount.';
  if (/is deauthorized|not authorized/i.test(text)) return 'The issuer has not approved this account for that asset.';
  if (/rejected|declined|denied|cancel/i.test(text) && !/Error\(Contract/.test(text)) return 'The wallet declined the request.';
  const code = text.match(/Error\(Contract, #(\d+)\)/);
  if (code && ERRORS[Number(code[1])]) return ERRORS[Number(code[1])];
  // Results unwrapped by the SDK carry the contract's doc comment instead.
  if (text.includes('do not add up to the size')) return ERRORS[11];
  if (text.includes('further than this fund can plausibly move')) return ERRORS[16];
  if (text.includes('too far from one dollar')) return ERRORS[17];
  if (text.includes('could never trade')) return ERRORS[19];
  const own = Object.values(ERRORS).find((m) => text.includes(m));
  if (own) return own;
  return text.length > 220 ? text.slice(0, 220) + '...' : text;
}
