import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bandBps, guardChecks, hours, type GuardInput } from './guard.ts';
import type { FundState } from './chain.ts';

const NOW = 1_800_000_000;
const state = (over: Partial<FundState> = {}): FundState => ({
  settings: { max_age_secs: 93_600n, max_move_bps: 50, redemption_days: 3 },
  paused: false,
  reference: { price: 100_000_000n, at: BigInt(NOW - 3600) },
  ...over,
});
const input = (over: Partial<GuardInput> = {}): GuardInput => ({
  now: NOW,
  fundCode: 'tUSDY',
  feedName: 'USDY',
  state: state(),
  raw: { price: 100_100_000n, timestamp: BigInt(NOW - 3600) },
  usdc: { price: 100_000_000_000_000n, timestamp: BigInt(NOW - 60) },
  windowShares: 0n,
  ...over,
});
const byLabel = (g: GuardInput) => Object.fromEntries(guardChecks(g).map((c) => [c.label, c]));

test('a healthy market passes every check', () => {
  const checks = guardChecks(input());
  assert.equal(checks.length, 5);
  assert.ok(checks.every((c) => c.ok), JSON.stringify(checks));
  assert.match(byLabel(input())['NAV is recent'].detail, /Still valid for 25 h/);
});

test('a price past the limit stops sales and says they reopen on the next update', () => {
  const c = byLabel(input({ raw: { price: 100_000_000n, timestamp: BigInt(NOW - 93_601) } }))['NAV is recent'];
  assert.equal(c.ok, false);
  assert.match(c.detail, /has not published USDY for 26 h, past the 26 h limit/);
  assert.match(c.detail, /reopen by themselves/);
});

test('the jump band grows by one step per day and stops at ten days', () => {
  const s = state({ reference: { price: 1n, at: BigInt(NOW) } });
  assert.equal(bandBps(s, NOW), 50);
  assert.equal(bandBps(s, NOW + 86_399), 50);
  assert.equal(bandBps(s, NOW + 86_400), 100);
  assert.equal(bandBps(s, NOW + 30 * 86_400), 500);
  assert.equal(bandBps(s, NOW - 86_400), 50);
});

test('a NAV jump beyond the band fails', () => {
  const c = byLabel(input({ raw: { price: 100_600_000n, timestamp: BigInt(NOW - 3600) } }))['NAV has not jumped'];
  assert.equal(c.ok, false);
  assert.match(c.detail, /60\.0 bps .* Allowed 50 bps/);
});

test('the dollar must be on its peg and recent', () => {
  assert.equal(byLabel(input({ usdc: { price: 99_400_000_000_000n, timestamp: BigInt(NOW - 60) } }))['The dollar is on its peg'].ok, false);
  assert.equal(byLabel(input({ usdc: { price: 100_000_000_000_000n, timestamp: BigInt(NOW - 3601) } }))['The dollar is on its peg'].ok, false);
  assert.equal(byLabel(input({ usdc: null }))['The dollar is on its peg'].ok, false);
});

test('shares held by the contract or a paused fund fail', () => {
  assert.equal(byLabel(input({ windowShares: 1n }))['Contract holds no fund shares'].ok, false);
  assert.equal(byLabel(input({ state: state({ paused: true }) }))['Fund is open'].ok, false);
});

test('hours reads well at every scale', () => {
  assert.equal(hours(30), '1 min');
  assert.equal(hours(1800), '30 min');
  assert.equal(hours(5400), '1.5 h');
  assert.equal(hours(90_000), '25 h');
});

test('constants match the contract and the deployment', () => {
  const rs = readFileSync(new URL('../../../contracts/window/src/guard.rs', import.meta.url), 'utf8');
  assert.match(rs, /const MAX_BAND_DAYS: u64 = 10;/);
  const sh = readFileSync(new URL('../../../scripts/deploy-testnet.sh', import.meta.url), 'utf8');
  assert.match(sh, /\\"cash_max_age_secs\\":3600/);
  assert.match(sh, /\\"max_depeg_bps\\":50/);
  assert.match(sh, /\\"max_age_secs\\":93600/);
});
