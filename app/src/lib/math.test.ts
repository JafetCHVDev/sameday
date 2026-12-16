import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ageText, cashFor, costBps, formatAmount, impliedYearlyYield, parseAmount, UNIT } from './math.ts';

test('parses plain amounts and rejects the rest', () => {
  assert.equal(parseAmount('1,234.5'), 12_345_000_000n);
  assert.equal(parseAmount('0.0000001'), 1n);
  assert.equal(parseAmount('0'), null);
  assert.equal(parseAmount('1.00000001'), null);
  assert.equal(parseAmount('-3'), null);
  assert.equal(parseAmount('1e3'), null);
});

test('formats with grouping and truncation', () => {
  assert.equal(formatAmount(12_345_678_900_000n), '1,234,567.89');
  assert.equal(formatAmount(5n), '0.00');
  assert.equal(formatAmount(-UNIT), '-1.00');
});

test('cash matches the contract math (same case as the Rust test)', () => {
  // 172.9 shares of tUSDY at NAV 1.15685258 and 1 bps, from the testnet run.
  const nav = 115_685_258n;
  const shares = 1_729_000_000n;
  assert.equal(cashFor(shares, nav, 1), (shares * nav * 9_999n) / (100_000_000n * 10_000n));
  assert.equal(cashFor(100n * UNIT, nav, 0), 1_156_852_580n);
  // The testnet sale of 100 shares at 1 bps paid exactly this (docs/e2e-testnet.json).
  assert.equal(cashFor(100n * UNIT, nav, 1), 1_156_736_894n);
});

test('turns a discount into a yearly yield', () => {
  assert.ok(Math.abs(impliedYearlyYield(10, 3) - 0.121789) < 1e-5);
  assert.equal(impliedYearlyYield(10, 0), 0);
});

test('measures the seller cost against NAV', () => {
  const nav = 100_000_000n;
  assert.equal(costBps(100n * UNIT, nav, 99n * UNIT), 100);
  assert.equal(costBps(100n * UNIT, nav, 100n * UNIT), 0);
});

test('describes ages', () => {
  assert.equal(ageText(30), '30 s ago');
  assert.equal(ageText(600), '10 min ago');
  assert.equal(ageText(7200), '2.0 h ago');
});
