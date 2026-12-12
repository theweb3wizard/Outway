/** Decimal-safe token amount helpers. All chain/API quantities stay in atomic integer units. */
export function amountToAtomic(value, decimals) {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 30) {
    throw new RangeError('Token decimals must be an integer between 0 and 30.');
  }
  if (typeof value !== 'string' || !/^\d+(?:\.\d*)?$/.test(value.trim())) {
    throw new TypeError('Enter a positive decimal amount without signs or exponent notation.');
  }
  const normalized = value.trim();
  const [whole, fraction = ''] = normalized.split('.');
  if (fraction.length > decimals) {
    throw new RangeError(`This asset supports at most ${decimals} decimal places.`);
  }
  const scale = 10n ** BigInt(decimals);
  const raw = BigInt(whole) * scale + BigInt((fraction + '0'.repeat(decimals)).slice(0, decimals) || '0');
  if (raw <= 0n) throw new RangeError('Amount must be greater than zero.');
  return raw.toString();
}

export function atomicToAmount(rawAmount, decimals, maxFractionDigits = decimals) {
  if (!/^\d+$/.test(String(rawAmount))) throw new TypeError('Atomic amount must be an unsigned integer string.');
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 30) throw new RangeError('Invalid token decimals.');
  const amount = BigInt(rawAmount);
  const scale = 10n ** BigInt(decimals);
  const whole = amount / scale;
  const fraction = (amount % scale).toString().padStart(decimals, '0').slice(0, Math.max(0, Math.min(decimals, maxFractionDigits)));
  return fraction ? `${whole}.${fraction}`.replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1') : whole.toString();
}

export function percentOfAtomic(rawAmount, percentage) {
  if (!/^\d+$/.test(String(rawAmount))) throw new TypeError('Atomic amount must be an unsigned integer string.');
  if (!Number.isInteger(percentage) || percentage < 1 || percentage > 100) throw new RangeError('Percentage must be 1–100.');
  return ((BigInt(rawAmount) * BigInt(percentage)) / 100n).toString();
}

export function differencePercent(inputAtomic, outputAtomic) {
  if (!/^\d+$/.test(String(inputAtomic)) || !/^\d+$/.test(String(outputAtomic))) throw new TypeError('Amounts must be unsigned integer strings.');
  const input = BigInt(inputAtomic);
  if (input === 0n) return null;
  const delta = BigInt(outputAtomic) - input;
  // Scale to 2 decimal places before converting to Number for display only.
  const basisPoints = (delta * 10000n) / input;
  return Number(basisPoints) / 100;
}
