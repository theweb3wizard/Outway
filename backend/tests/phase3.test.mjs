import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getJupiterQuote, executeJupiterOrder } from '../src/providers.mjs';
import { upsertWatchForWallet, listWatchesForWallet, evaluateWatches } from '../src/watchEngine.mjs';

const MINT = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TAKER = '11111111111111111111111111111111';
const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('Jupiter order with taker returns transaction and requestId for wallet review', async () => {
  let requestedUrl = '';
  const fetchImpl = async (input) => {
    requestedUrl = String(input);
    return jsonResponse({
      inputMint: MINT,
      outputMint: USDC,
      inAmount: '100000000',
      outAmount: '14500000',
      requestId: 'req-123',
      transaction: 'AQAAAAAAAA==',
    });
  };
  const order = await getJupiterQuote({ inputMint: MINT, outputMint: USDC, amount: '100000000', taker: TAKER }, { env: { JUPITER_API_KEY: 'test-key' }, fetchImpl });
  assert.equal(new URL(requestedUrl).searchParams.get('taker'), TAKER);
  assert.equal(order.transaction, 'AQAAAAAAAA==');
  assert.equal(order.requestId, 'req-123');
});

test('Jupiter execute forwards signedTransaction and requestId and maps confirmed status', async () => {
  let postedBody = null;
  const fetchImpl = async (_input, options) => {
    postedBody = JSON.parse(options.body);
    return jsonResponse({ status: 'Success', signature: '5abcSig', slot: 123456 });
  };
  const result = await executeJupiterOrder({ signedTransaction: 'AQAAAAAAAA==', requestId: 'req-123' }, { env: { JUPITER_API_KEY: 'test-key' }, fetchImpl });
  assert.equal(postedBody.signedTransaction, 'AQAAAAAAAA==');
  assert.equal(postedBody.requestId, 'req-123');
  assert.equal(result.status, 'confirmed');
  assert.equal(result.signature, '5abcSig');
  assert.equal(result.explorerUrl, 'https://solscan.io/tx/5abcSig');
});

test('watch engine triggers push alert on reserve drop, dedupes cooldown, and ignores provider errors', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'exitcheck-watch-'));
  const storePath = path.join(tmpDir, 'watches.json');
  try {
    await upsertWatchForWallet(TAKER, {
      mint: USDC,
      name: 'USD Coin',
      symbol: 'USDC',
      metric: 'reserve_drop',
      thresholdPercent: 15,
      baselineReserveUsd: '100000',
      baselinePriceUsd: '1.00',
      expoPushToken: 'ExponentPushToken[test-token-123]',
    }, { storePath });

    let pushSentCount = 0;
    const dropFetch = async (input) => {
      const url = String(input);
      if (url.startsWith('https://exp.host/')) {
        pushSentCount += 1;
        return jsonResponse({ data: { status: 'ok' } });
      }
      if (url === 'https://rpc.test') return jsonResponse({ result: { value: null } });
      if (url.endsWith('/info')) return jsonResponse({ data: { attributes: {} } });
      return jsonResponse({ data: { attributes: { name: 'USD Coin', symbol: 'USDC', decimals: 6, price_usd: '1.00', total_reserve_in_usd: '75000', volume_usd: { h24: '50000' } } } });
    };

    const first = await evaluateWatches({ walletAddress: TAKER, env: { SOLANA_RPC_URL: 'https://rpc.test', COINGECKO_API_KEY: 'cg-test' }, fetchImpl: dropFetch, storePath });
    assert.equal(first.results[0].triggered, true);
    assert.equal(first.results[0].pushStatus, 'sent');
    assert.equal(pushSentCount, 1);

    // Second immediate run must be deduped by cooldown
    const second = await evaluateWatches({ walletAddress: TAKER, env: { SOLANA_RPC_URL: 'https://rpc.test', COINGECKO_API_KEY: 'cg-test' }, fetchImpl: dropFetch, storePath });
    assert.equal(second.results[0].pushStatus, 'cooldown_deduped');
    assert.equal(pushSentCount, 1);

    // Provider error must NEVER trigger a market alert
    const errorFetch = async () => jsonResponse({ error: 'rate limited' }, 429);
    const third = await evaluateWatches({ walletAddress: TAKER, env: { SOLANA_RPC_URL: 'https://rpc.test', COINGECKO_API_KEY: 'cg-test' }, fetchImpl: errorFetch, storePath });
    assert.equal(third.results[0].triggered, false);
    assert.equal(third.results[0].status, 'provider_error');

    const listed = await listWatchesForWallet(TAKER, { storePath });
    assert.equal(listed.observations.length, 1);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
