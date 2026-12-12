import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign as signMessage } from 'node:crypto';
import { once } from 'node:events';

const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function encodeBase58(bytes) {
  let value = 0n;
  for (const byte of bytes) value = value * 256n + BigInt(byte);
  let encoded = '';
  while (value > 0n) { const remainder = Number(value % 58n); encoded = alphabet[remainder] + encoded; value /= 58n; }
  let leading = 0;
  while (leading < bytes.length && bytes[leading] === 0) leading += 1;
  return '1'.repeat(leading) + encoded;
}

test('wallet nonce is bound to the signer and replay is rejected', async () => {
  process.env.PORT = '0';
  process.env.SESSION_SECRET = 'test-secret-with-enough-randomness';
  process.env.APP_ORIGIN = 'https://exitcheck.test';
  const { server, readSession } = await import(`../src/server.mjs?test=${Date.now()}`);
  if (!server.listening) await once(server, 'listening');
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicBytes = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  const walletAddress = encodeBase58(publicBytes);

  try {
    const nonceResponse = await fetch(`${baseUrl}/api/watch/nonce`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ walletAddress }) });
    assert.equal(nonceResponse.status, 200);
    const challenge = await nonceResponse.json();
    assert.match(challenge.message, /App origin: https:\/\/exitcheck.test/);
    assert.match(challenge.message, /does not authorize a transaction or transfer funds/);

    const signature = signMessage(null, Buffer.from(challenge.message, 'utf8'), privateKey).toString('base64');
    const verifyResponse = await fetch(`${baseUrl}/api/watch/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ walletAddress, nonce: challenge.nonce, signature }) });
    assert.equal(verifyResponse.status, 200);
    const verified = await verifyResponse.json();
    assert.equal(verified.status, 'verified');
    assert.equal(verified.syncStatus, 'verification_only');
    assert.equal(readSession({ headers: { authorization: `Bearer ${verified.sessionToken}` } }), walletAddress);

    const replayResponse = await fetch(`${baseUrl}/api/watch/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ walletAddress, nonce: challenge.nonce, signature }) });
    assert.equal(replayResponse.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
