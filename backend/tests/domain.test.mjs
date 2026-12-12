import test from 'node:test';
import assert from 'node:assert/strict';
import { amountToAtomic, atomicToAmount, percentOfAtomic, differencePercent } from '../../shared/amounts.mjs';
import { isSolanaAddress } from '../../shared/solana-address.mjs';

const SOL = 'So11111111111111111111111111111111111111112';

test('decimal amount conversion is exact for SOL and six-decimal assets', () => {
  assert.equal(amountToAtomic('1.025', 9), '1025000000');
  assert.equal(amountToAtomic('12.340001', 6), '12340001');
  assert.equal(atomicToAmount('12340001', 6), '12.340001');
});

test('amount conversion rejects imprecise or malformed values', () => {
  assert.throws(() => amountToAtomic('1.0000000001', 9), /decimal places/);
  assert.throws(() => amountToAtomic('1e-3', 9), /decimal amount/);
  assert.throws(() => amountToAtomic('0', 9), /greater than zero/);
});

test('position slices use integer arithmetic', () => {
  assert.equal(percentOfAtomic('123456789', 25), '30864197');
  assert.equal(percentOfAtomic('123456789', 50), '61728394');
});

test('round-trip difference is calculated from atomic values', () => {
  assert.equal(differencePercent('1000000000', '970000000'), -3);
  assert.equal(differencePercent('1000000000', '1010000000'), 1);
});

test('Solana address validation decodes to exactly 32 bytes', () => {
  assert.equal(isSolanaAddress(SOL), true);
  assert.equal(isSolanaAddress('not-a-solana-address'), false);
  assert.equal(isSolanaAddress(`${SOL}1`), false);
});
