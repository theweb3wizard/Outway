import http from 'node:http';
import { randomBytes, createPublicKey, verify as verifySignature, createHmac, timingSafeEqual } from 'node:crypto';
import { getTokenEvidence, getJupiterQuote, executeJupiterOrder, getPortfolio } from './providers.mjs';
import { listWatchesForWallet, upsertWatchForWallet, updateWatchForWallet, deleteWatchForWallet, evaluateWatches } from './watchEngine.mjs';
import { decodeBase58, isSolanaAddress } from '../../shared/solana-address.mjs';

const PORT = Number(process.env.PORT || 8787);
const APP_ORIGIN = process.env.APP_ORIGIN || 'https://exitcheck.app';
const nonceStore = new Map();
const rateLimits = new Map();
const MAX_BODY_BYTES = 32 * 1024;

function json(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'access-control-allow-origin': process.env.CORS_ORIGIN || '*',
    'access-control-allow-headers': 'content-type, authorization',
    'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  });
  res.end(body);
}

function rateLimit(req) {
  const key = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const existing = rateLimits.get(key);
  if (rateLimits.size > 5000) {
    for (const [oldKey, oldRecord] of rateLimits) { if (now - oldRecord.startedAt >= 60_000) rateLimits.delete(oldKey); }
  }
  if (!existing || now - existing.startedAt >= 60_000) {
    rateLimits.set(key, { startedAt: now, count: 1 });
    return true;
  }
  existing.count += 1;
  return existing.count <= Number(process.env.RATE_LIMIT_PER_MINUTE || 90);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('Request body is too large.'), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
  catch { throw Object.assign(new Error('Request body must be valid JSON.'), { status: 400 }); }
}

function makeSessionToken(walletAddress) {
  const secret = process.env.SESSION_SECRET || 'development-only-change-me';
  const payload = Buffer.from(JSON.stringify({ walletAddress, exp: Date.now() + 12 * 60 * 60 * 1000 })).toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function readSession(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  const secret = process.env.SESSION_SECRET || 'development-only-change-me';
  const expected = createHmac('sha256', secret).update(payload).digest();
  let supplied;
  try { supplied = Buffer.from(signature, 'base64url'); } catch { return null; }
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return parsed.exp > Date.now() && isSolanaAddress(parsed.walletAddress) ? parsed.walletAddress : null;
  } catch { return null; }
}

async function verifyWalletSignature({ walletAddress, nonce, signature }) {
  const record = nonceStore.get(nonce);
  if (!record || record.walletAddress !== walletAddress || record.expiresAt < Date.now()) return false;
  let signatureBytes;
  try { signatureBytes = Buffer.from(signature, 'base64'); } catch { return false; }
  if (signatureBytes.length !== 64) return false;
  const publicKeyBytes = Buffer.from(decodeBase58(walletAddress));
  const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex');
  const publicKey = createPublicKey({ key: Buffer.concat([spkiPrefix, publicKeyBytes]), format: 'der', type: 'spki' });
  const valid = verifySignature(null, Buffer.from(record.message, 'utf8'), publicKey, signatureBytes);
  if (valid) nonceStore.delete(nonce);
  return valid;
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'access-control-allow-origin': process.env.CORS_ORIGIN || '*', 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS' });
    return res.end();
  }
  if (!rateLimit(req)) return json(res, 429, { status: 'rate_limited', error: 'Too many requests. Retry after a short pause.' });

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  try {
    if (req.method === 'GET' && url.pathname === '/health') {
      return json(res, 200, { status: 'ok', service: 'exitcheck-api', time: new Date().toISOString(), providers: { coingeckoConfigured: Boolean(process.env.COINGECKO_API_KEY), jupiterKeyConfigured: Boolean(process.env.JUPITER_API_KEY), solanaRpcConfigured: Boolean(process.env.SOLANA_RPC_URL) } });
    }
    if (req.method === 'GET' && url.pathname === '/api/token') {
      const mint = url.searchParams.get('mint') || '';
      const data = await getTokenEvidence(mint);
      return json(res, 200, data);
    }
    if (req.method === 'GET' && url.pathname === '/api/quote') {
      const inputMint = url.searchParams.get('inputMint') || '';
      const outputMint = url.searchParams.get('outputMint') || '';
      const amount = url.searchParams.get('amount') || '';
      const data = await getJupiterQuote({ inputMint, outputMint, amount });
      return json(res, 200, data);
    }
    if (req.method === 'GET' && url.pathname === '/api/portfolio') {
      const walletAddress = url.searchParams.get('walletAddress') || '';
      const data = await getPortfolio(walletAddress);
      return json(res, 200, data);
    }
    if (req.method === 'POST' && url.pathname === '/api/watch/nonce') {
      const body = await readBody(req);
      const walletAddress = String(body.walletAddress || '');
      if (!isSolanaAddress(walletAddress)) return json(res, 400, { error: 'A valid wallet address is required.' });
      const nonce = randomBytes(24).toString('base64url');
      const expiresAt = Date.now() + 5 * 60 * 1000;
      const message = [
        'ExitCheck — Enable synced watch ownership',
        `App origin: ${APP_ORIGIN}`,
        `Wallet: ${walletAddress}`,
        'Network: solana:mainnet',
        `Nonce: ${nonce}`,
        `Issued: ${new Date().toISOString()}`,
        `Expires: ${new Date(expiresAt).toISOString()}`,
        'Purpose: Prove control of this public wallet address to associate it with optional ExitCheck watch settings.',
        'This signature does not authorize a transaction or transfer funds.',
      ].join('\n');
      for (const [oldNonce, oldRecord] of nonceStore) { if (oldRecord.expiresAt < Date.now()) nonceStore.delete(oldNonce); }
      if (nonceStore.size >= 5000) nonceStore.delete(nonceStore.keys().next().value);
      nonceStore.set(nonce, { walletAddress, message, expiresAt });
      return json(res, 200, { nonce, message, expiresAt: new Date(expiresAt).toISOString() });
    }
    if (req.method === 'POST' && url.pathname === '/api/watch/verify') {
      const body = await readBody(req);
      const walletAddress = String(body.walletAddress || '');
      const nonce = String(body.nonce || '');
      const signature = String(body.signature || '');
      if (!isSolanaAddress(walletAddress) || !nonce || !signature) return json(res, 400, { error: 'Wallet, nonce, and signature are required.' });
      const valid = await verifyWalletSignature({ walletAddress, nonce, signature });
      if (!valid) return json(res, 401, { status: 'rejected', error: 'Wallet signature could not be verified or the nonce expired.' });
      const sessionToken = makeSessionToken(walletAddress);
      return json(res, 200, { status: 'verified', walletAddress, sessionToken, verifiedAt: new Date().toISOString(), syncStatus: 'synced_ready', note: 'Signature proves control of this address for the stated message only. It does not authorize token movement.' });
    }
    if (req.method === 'GET' && url.pathname === '/api/watches') {
      const walletAddress = readSession(req);
      if (!walletAddress) return json(res, 401, { error: 'A valid wallet-ownership session is required.' });
      const data = await listWatchesForWallet(walletAddress);
      return json(res, 200, data);
    }
    if (req.method === 'POST' && url.pathname === '/api/watches') {
      const walletAddress = readSession(req);
      if (!walletAddress) return json(res, 401, { error: 'A valid wallet-ownership session is required.' });
      const body = await readBody(req);
      const watch = await upsertWatchForWallet(walletAddress, body);
      return json(res, 201, { watch });
    }
    if (req.method === 'POST' && url.pathname === '/api/watches/evaluate') {
      const walletAddress = readSession(req);
      if (!walletAddress) return json(res, 401, { error: 'A valid wallet-ownership session is required.' });
      const report = await evaluateWatches({ walletAddress });
      return json(res, 200, report);
    }
    if (req.method === 'PATCH' && url.pathname.startsWith('/api/watches/')) {
      const walletAddress = readSession(req);
      if (!walletAddress) return json(res, 401, { error: 'A valid wallet-ownership session is required.' });
      const id = decodeURIComponent(url.pathname.slice('/api/watches/'.length));
      const body = await readBody(req);
      const watch = await updateWatchForWallet(walletAddress, id, body);
      return json(res, 200, { watch });
    }
    if (req.method === 'DELETE' && url.pathname.startsWith('/api/watches/')) {
      const walletAddress = readSession(req);
      if (!walletAddress) return json(res, 401, { error: 'A valid wallet-ownership session is required.' });
      const id = decodeURIComponent(url.pathname.slice('/api/watches/'.length));
      const result = await deleteWatchForWallet(walletAddress, id);
      return json(res, 200, result);
    }
    if (req.method === 'POST' && url.pathname === '/api/swap/order') {
      const body = await readBody(req);
      const order = await getJupiterQuote({
        inputMint: String(body.inputMint || ''),
        outputMint: String(body.outputMint || ''),
        amount: String(body.amount || ''),
        taker: String(body.taker || ''),
      });
      return json(res, 200, order);
    }
    if (req.method === 'POST' && url.pathname === '/api/swap/execute') {
      const body = await readBody(req);
      const result = await executeJupiterOrder({
        signedTransaction: body.signedTransaction,
        requestId: body.requestId,
      });
      return json(res, 200, result);
    }
    return json(res, 404, { error: 'Route not found.' });
  } catch (error) {
    const status = Number(error?.status) || (error?.name === 'TimeoutError' ? 504 : 502);
    const code = error?.code || (status === 429 ? 'RATE_LIMITED' : 'PROVIDER_ERROR');
    return json(res, status, { status: status === 429 ? 'rate_limited' : 'provider_error', code, error: error?.message || 'Request failed.' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  process.stdout.write(`ExitCheck API listening on http://0.0.0.0:${PORT}\n`);
});

if (process.env.NODE_ENV !== 'test' && process.env.DISABLE_WATCH_POLL !== '1') {
  const pollTimer = setInterval(() => {
    evaluateWatches().catch(() => undefined);
  }, 5 * 60 * 1000);
  pollTimer.unref();
}

export { server, makeSessionToken, readSession, verifyWalletSignature };
