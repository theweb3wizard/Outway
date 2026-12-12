import test from 'node:test';
import assert from 'node:assert/strict';
import { getJupiterQuote, getTokenEvidence, getPortfolio } from '../src/providers.mjs';

const MINT = 'So11111111111111111111111111111111111111112';
const WALLET = '11111111111111111111111111111111';
const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function tokenRpcResponse() {
  const data = Buffer.alloc(82);
  data.writeUInt8(9, 44);
  data.writeUInt8(1, 45);
  return jsonResponse({ jsonrpc: '2.0', id: 'exitcheck-mint', result: { value: { owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', lamports: 1461600, data: [data.toString('base64'), 'base64'] } } });
}

test('CoinGecko and RPC evidence are normalized as separate sources', async () => {
  const fetchImpl = async (input) => {
    const url = String(input);
    if (url === 'https://rpc.test') return tokenRpcResponse();
    if (url.endsWith('/info')) return jsonResponse({ data: { attributes: { coingecko_coin_id: 'wrapped-solana', gt_score: 81, websites: [], twitter_handle: null, description: 'Solana native token' } } });
    return jsonResponse({ data: { attributes: { name: 'Wrapped SOL', symbol: 'SOL', decimals: 9, price_usd: '145.25', total_reserve_in_usd: '1234567', volume_usd: { h24: '98765' }, market_cap_usd: '0', last_trade_timestamp: '1790000000' }, relationships: { top_pools: { data: [{ id: 'solana_pool-id', type: 'pool' }] } } } });
  };
  const evidence = await getTokenEvidence(MINT, { env: { SOLANA_RPC_URL: 'https://rpc.test', COINGECKO_API_KEY: 'test-key', COINGECKO_API_BASE_URL: 'https://cg.test/api/v3' }, fetchImpl });
  assert.equal(evidence.status, 'available');
  assert.equal(evidence.chain.status, 'available');
  assert.equal(evidence.chain.decimals, 9);
  assert.equal(evidence.market.status, 'available');
  assert.equal(evidence.market.priceUsd, '145.25');
  assert.deepEqual(evidence.market.topPoolIds, ['solana_pool-id']);
  assert.equal(evidence.info.coingeckoId, 'wrapped-solana');
  assert.match(evidence.attribution, /CoinGecko/);
});

test('missing CoinGecko credentials become provider_error, not a negative token verdict', async () => {
  const fetchImpl = async () => tokenRpcResponse();
  const evidence = await getTokenEvidence(MINT, { env: { SOLANA_RPC_URL: 'https://rpc.test' }, fetchImpl });
  assert.equal(evidence.chain.status, 'available');
  assert.equal(evidence.market.status, 'provider_error');
  assert.equal(evidence.status, 'partial_data');
  assert.match(evidence.market.error, /not configured/);
});

test('Jupiter quote is exact-amount and quote-only', async () => {
  let requestedUrl = '';
  const fetchImpl = async (input) => {
    requestedUrl = String(input);
    return jsonResponse({ inputMint: MINT, outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', inAmount: '1000000000', outAmount: '145250000', priceImpact: -0.12, priceImpactPct: '-0.0012', feeBps: 9, router: 'metis', routePlan: [{ swapInfo: { label: 'Raydium' }, percent: 100 }], requestId: 'request-test', transaction: null });
  };
  const quote = await getJupiterQuote({ inputMint: MINT, outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', amount: '1000000000' }, { env: { JUPITER_API_KEY: 'test-key' }, fetchImpl });
  assert.equal(quote.status, 'quote_available');
  assert.equal(quote.inAmount, '1000000000');
  assert.equal(quote.outAmount, '145250000');
  assert.equal(quote.priceImpact, -0.12);
  assert.equal(quote.feeBps, 9);
  assert.equal(quote.transaction, null);
  assert.match(quote.note, /Quote only/);
  assert.equal(new URL(requestedUrl).searchParams.get('amount'), '1000000000');
  assert.equal(new URL(requestedUrl).searchParams.has('taker'), false);
});


test('Jupiter quote requests fail clearly when the required server API key is missing', async () => {
  await assert.rejects(
    () => getJupiterQuote({ inputMint: MINT, outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', amount: '1' }, { env: {}, fetchImpl: async () => { throw new Error('fetch should not run'); } }),
    (error) => error.status === 503 && error.code === 'JUPITER_NOT_CONFIGURED',
  );
});

test('portfolio combines native SOL and parsed SPL account results', async () => {
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    if (body.method === 'getBalance') return jsonResponse({ result: { value: 2_500_000_000 } });
    const programId = body.params[1].programId;
    if (programId !== 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA') return jsonResponse({ result: { value: [] } });
    return jsonResponse({ result: { value: [{ pubkey: 'associated-account', account: { owner: programId, data: { parsed: { info: { mint: MINT, tokenAmount: { amount: '2500000', decimals: 6, uiAmountString: '2.5' } } } } } }] } });
  };
  const portfolio = await getPortfolio(WALLET, { env: { SOLANA_RPC_URL: 'https://rpc.test' }, fetchImpl });
  assert.equal(portfolio.solBalanceAtomic, '2500000000');
  assert.equal(portfolio.holdings.length, 1); // The same holding must not be duplicated across token-program queries.
  assert.equal(portfolio.holdings[0].amountAtomic, '2500000');
});

test('portfolio retains successful token-program data when the other program query fails', async () => {
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    if (body.method === 'getBalance') return jsonResponse({ result: { value: 900000000 } });
    const programId = body.params[1].programId;
    if (programId === 'TokenzQdBNbLqP5VEhdkAS6EPFhWeWmKx6JH8f6v7n') return jsonResponse({ error: { message: 'Token-2022 unavailable' } }, 503);
    return jsonResponse({ result: { value: [{ pubkey: 'classic-account', account: { owner: programId, data: { parsed: { info: { mint: MINT, tokenAmount: { amount: '10', decimals: 0, uiAmountString: '10' } } } } } }] } });
  };
  const portfolio = await getPortfolio(WALLET, { env: { SOLANA_RPC_URL: 'https://rpc.test' }, fetchImpl });
  assert.equal(portfolio.solBalanceAtomic, '900000000');
  assert.equal(portfolio.holdings.length, 1);
  assert.match(portfolio.coverage, /Partial coverage/);
});
