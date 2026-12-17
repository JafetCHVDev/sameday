import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ERRORS, explain } from './errors.ts';

test('every contract error has a sentence for the user', () => {
  const rust = readFileSync(new URL('../../../contracts/window/src/types.rs', import.meta.url), 'utf8');
  const body = rust.slice(rust.indexOf('pub enum Error'));
  const codes = [...body.slice(0, body.indexOf('}')).matchAll(/=\s*(\d+),/g)].map((m) => Number(m[1]));
  assert.ok(codes.length >= 19);
  for (const c of codes) assert.ok(ERRORS[c], `no message for contract error #${c}`);
});

test('reads contract error codes from simulation failures', () => {
  assert.equal(explain(new Error('HostError: Error(Contract, #14)')), ERRORS[14]);
  assert.equal(explain('Error(Contract, #10) in sell'), ERRORS[10]);
});

test('reads the doc comments the SDK puts in unwrapped results', () => {
  assert.equal(explain(new Error('The bids that can trade now do not add up to the size asked for.')), ERRORS[11]);
  assert.equal(explain(new Error('NAV moved further than this fund can plausibly move.')), ERRORS[16]);
  assert.equal(explain(new Error('A bid whose highest NAV is below today\'s could never trade.')), ERRORS[19]);
});

test('asset contract failures win over our own codes', () => {
  // The SAC raises its own numbered errors, which must not be read as ours.
  assert.equal(explain(new Error('Error(Contract, #13): trustline entry is missing for account')),
    'This account has no trustline for one of the assets yet.');
  assert.equal(explain(new Error('Error(Contract, #10): balance is not sufficient to spend')),
    'Not enough balance for that amount.');
  assert.equal(explain(new Error('Error(Contract, #3): account is deauthorized')),
    'The issuer has not approved this account for that asset.');
});

test('a wallet refusal is not mistaken for a contract error', () => {
  assert.equal(explain(new Error('User declined the request')), 'The wallet declined the request.');
  assert.equal(explain(new Error('Error(Contract, #12) rejected')), ERRORS[12]);
});

test('unknown errors pass through, shortened', () => {
  assert.equal(explain(new Error('network down')), 'network down');
  const long = explain('x'.repeat(500));
  assert.equal(long.length, 223);
  assert.ok(long.endsWith('...'));
});
