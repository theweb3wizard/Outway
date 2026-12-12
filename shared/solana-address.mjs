const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const INDEX = new Map([...ALPHABET].map((char, index) => [char, index]));

export function decodeBase58(value) {
  if (typeof value !== 'string' || value.length < 32 || value.length > 44) throw new TypeError('Invalid Solana address length.');
  let number = 0n;
  for (const char of value) {
    const digit = INDEX.get(char);
    if (digit === undefined) throw new TypeError('Address contains a character that is not valid base58.');
    number = number * 58n + BigInt(digit);
  }
  let hex = number.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  const bytes = number === 0n ? [] : hex.match(/.{2}/g).map((part) => Number.parseInt(part, 16));
  let leadingZeroes = 0;
  while (leadingZeroes < value.length && value[leadingZeroes] === '1') leadingZeroes += 1;
  const decoded = new Uint8Array(leadingZeroes + bytes.length);
  decoded.set(bytes, leadingZeroes);
  return decoded;
}

export function isSolanaAddress(value) {
  try { return decodeBase58(value).length === 32; } catch { return false; }
}
