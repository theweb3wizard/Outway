import { isSolanaAddress } from '../../shared/solana-address.mjs';

const CG_NETWORK = 'solana';
const JUPITER_ORDER_URL = 'https://api.jup.ag/swap/v2/order';
const JUPITER_EXECUTE_URL = 'https://api.jup.ag/swap/v2/execute';
const SUPPORTED_TOKEN_PROGRAMS = new Set([
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
]);

async function readJson(response) {
  const text = await response.text();
  let payload;
  try { payload = text ? JSON.parse(text) : {}; }
  catch { throw new Error('Provider returned a malformed response.'); }
  if (!response.ok || payload?.error) {
    const providerMessage = typeof payload?.error === 'string' ? payload.error : payload?.error?.message;
    const error = new Error(providerMessage || payload?.message || `Provider returned HTTP ${response.status}.`);
    error.status = response.status;
    error.providerBody = payload;
    throw error;
  }
  return payload;
}

async function coingeckoRequest(path, env, fetchImpl) {
  if (!env.COINGECKO_API_KEY) {
    const error = new Error('CoinGecko API key is not configured on the server.');
    error.code = 'COINGECKO_NOT_CONFIGURED';
    error.status = 503;
    throw error;
  }
  const base = (env.COINGECKO_API_BASE_URL || 'https://pro-api.coingecko.com/api/v3').replace(/\/$/, '');
  const response = await fetchImpl(`${base}${path}`, {
    headers: { 'x-cg-pro-api-key': env.COINGECKO_API_KEY, accept: 'application/json' },
    signal: AbortSignal.timeout(12000),
  });
  return readJson(response);
}

function getAttributes(payload) {
  return payload?.data?.attributes && typeof payload.data.attributes === 'object' ? payload.data.attributes : null;
}

export async function getTokenEvidence(mint, { env = process.env, fetchImpl = fetch } = {}) {
  if (!isSolanaAddress(mint)) {
    const error = new Error('Enter a valid 32-byte Solana mint address.');
    error.status = 400;
    error.code = 'INVALID_MINT';
    throw error;
  }

  const fetchedAt = new Date().toISOString();
  const rpcUrl = env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
  let chain = { status: 'provider_error', program: null, decimals: null, initialized: null, mintAuthorityPresent: null, freezeAuthorityPresent: null, error: null };
  try {
    const rpcResponse = await fetchImpl(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'exitcheck-mint', method: 'getAccountInfo', params: [mint, { encoding: 'base64', commitment: 'confirmed' }] }),
      signal: AbortSignal.timeout(12000),
    });
    const rpc = await readJson(rpcResponse);
    const account = rpc?.result?.value;
    if (!account) {
      chain = { ...chain, status: 'not_found', error: 'No account was returned for this address.' };
    } else {
      const bytes = Buffer.from(account.data?.[0] || '', 'base64');
      const supportedProgram = SUPPORTED_TOKEN_PROGRAMS.has(account.owner);
      const mintLayout = bytes.length === 82 || (account.owner === 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' && bytes.length > 82 && bytes.readUInt8(82) === 1);
      const option = (offset) => bytes.length >= offset + 4 && bytes.readUInt32LE(offset) === 1;
      chain = {
        status: !supportedProgram || !mintLayout ? 'unsupported' : 'available',
        program: account.owner || null,
        decimals: supportedProgram && mintLayout ? bytes.readUInt8(44) : null,
        initialized: supportedProgram && mintLayout ? bytes.readUInt8(45) === 1 : null,
        mintAuthorityPresent: supportedProgram && mintLayout ? option(0) : null,
        freezeAuthorityPresent: supportedProgram && mintLayout ? option(46) : null,
        lamports: String(account.lamports ?? ''),
        error: !supportedProgram ? 'The account owner is not a supported SPL Token program.' : !mintLayout ? 'The token-program account does not match a recognized mint layout.' : null,
      };
    }
  } catch (error) {
    chain = { ...chain, error: error.message || 'Solana RPC request failed.' };
  }

  let market = { status: 'provider_error', name: null, symbol: null, decimals: null, imageUrl: null, priceUsd: null, reserveUsd: null, volume24hUsd: null, marketCapUsd: null, fdvUsd: null, priceChange24h: null, topPoolIds: [], sourceUpdatedAt: null, error: null };
  let pools = [];
  let info = { status: 'unavailable', coingeckoId: null, gtScore: null, websites: [], twitterHandle: null, description: null, sourceUpdatedAt: null, error: null };
  const encodedMint = encodeURIComponent(mint);
  const [dataResult, infoResult] = await Promise.allSettled([
    coingeckoRequest(`/onchain/networks/${CG_NETWORK}/tokens/${encodedMint}?include=top_pools`, env, fetchImpl),
    coingeckoRequest(`/onchain/networks/${CG_NETWORK}/tokens/${encodedMint}/info`, env, fetchImpl),
  ]);

  if (dataResult.status === 'fulfilled') {
    const payload = dataResult.value;
    const attributes = getAttributes(payload);
    if (attributes) {
      const includedPools = Array.isArray(payload?.included)
        ? payload.included
            .filter((item) => item?.type === 'pool' && item?.attributes)
            .map((item) => ({
              id: item.id || null,
              address: typeof item.attributes.address === 'string' ? item.attributes.address : null,
              name: typeof item.attributes.name === 'string' ? item.attributes.name : null,
              dex: typeof item.relationships?.dex?.data?.id === 'string' ? item.relationships.dex.data.id : null,
              createdAt: typeof item.attributes.pool_created_at === 'string' ? item.attributes.pool_created_at : null,
              reserveUsd: item.attributes.reserve_in_usd ?? null,
              volume24hUsd: item.attributes.volume_usd?.h24 ?? null,
              priceChange24h: item.attributes.price_change_percentage?.h24 ?? null,
              txns24hBuys: typeof item.attributes.transactions?.h24?.buys === 'number' ? item.attributes.transactions.h24.buys : null,
              txns24hSells: typeof item.attributes.transactions?.h24?.sells === 'number' ? item.attributes.transactions.h24.sells : null,
            }))
            .sort((a, b) => (Number(b.reserveUsd) || 0) - (Number(a.reserveUsd) || 0))
            .slice(0, 3)
        : [];
      pools = includedPools;
      market = {
        status: 'available',
        name: typeof attributes.name === 'string' ? attributes.name : null,
        symbol: typeof attributes.symbol === 'string' ? attributes.symbol : null,
        decimals: Number.isInteger(attributes.decimals) ? attributes.decimals : null,
        imageUrl: typeof attributes.image_url === 'string' ? attributes.image_url : null,
        priceUsd: attributes.price_usd ?? null,
        reserveUsd: attributes.total_reserve_in_usd ?? null,
        volume24hUsd: attributes.volume_usd?.h24 ?? null,
        marketCapUsd: attributes.market_cap_usd ?? null,
        fdvUsd: attributes.fdv_usd ?? null,
        priceChange24h: attributes.price_change_percentage?.h24 ?? includedPools[0]?.priceChange24h ?? null,
        topPoolIds: (payload?.data?.relationships?.top_pools?.data || []).map((pool) => pool.id).filter(Boolean),
        sourceUpdatedAt: attributes.last_trade_timestamp && Number.isFinite(Number(attributes.last_trade_timestamp)) ? new Date(Number(attributes.last_trade_timestamp) * 1000).toISOString() : null,
        error: null,
      };
    } else {
      market.status = 'partial_data';
      market.error = 'CoinGecko returned a response without token attributes.';
    }
  } else {
    const error = dataResult.reason;
    market.status = error?.status === 404 ? 'not_listed' : 'provider_error';
    market.error = error?.message || 'CoinGecko token data request failed.';
  }

  if (infoResult.status === 'fulfilled') {
    const attributes = getAttributes(infoResult.value);
    info = attributes ? {
      status: 'available',
      coingeckoId: attributes.coingecko_coin_id || null,
      gtScore: typeof attributes.gt_score === 'number' ? attributes.gt_score : null,
      websites: Array.isArray(attributes.websites) ? attributes.websites.filter((item) => typeof item === 'string') : [],
      twitterHandle: typeof attributes.twitter_handle === 'string' ? attributes.twitter_handle : null,
      description: typeof attributes.description === 'string' ? attributes.description : null,
      sourceUpdatedAt: null,
      error: null,
    } : { ...info, status: 'partial_data', error: 'CoinGecko returned no token info attributes.' };
  } else {
    info = { ...info, status: infoResult.reason?.status === 404 ? 'not_listed' : 'provider_error', error: infoResult.reason?.message || 'CoinGecko info request failed.' };
  }

  const decimals = chain.decimals ?? market.decimals;
  const overallStatus = market.status === 'available' && chain.status === 'available' ? 'available' : 'partial_data';
  return {
    network: 'solana-mainnet', mint, fetchedAt, status: overallStatus,
    token: { name: market.name || null, symbol: market.symbol || null, decimals, imageUrl: market.imageUrl || null },
    chain,
    market,
    pools,
    info,
    attribution: 'Data provided by CoinGecko',
    caveat: 'Market indexing and mint-account facts are separate evidence sources. Neither is a token-safety verdict.',
  };
}

export async function getJupiterQuote({ inputMint, outputMint, amount, taker }, { env = process.env, fetchImpl = fetch } = {}) {
  if (!isSolanaAddress(inputMint) || !isSolanaAddress(outputMint)) {
    const error = new Error('Both input and output must be valid Solana mint addresses.');
    error.status = 400;
    error.code = 'INVALID_MINT';
    throw error;
  }
  if (inputMint === outputMint) {
    const error = new Error('Input and output mint must be different.');
    error.status = 400;
    error.code = 'SAME_MINT';
    throw error;
  }
  if (typeof amount !== 'string' || !/^\d+$/.test(amount) || BigInt(amount) <= 0n) {
    const error = new Error('Amount must be a positive integer in atomic token units.');
    error.status = 400;
    error.code = 'INVALID_AMOUNT';
    throw error;
  }
  if (taker !== undefined && taker !== null && taker !== '' && !isSolanaAddress(taker)) {
    const error = new Error('Taker must be a valid Solana wallet address.');
    error.status = 400;
    error.code = 'INVALID_TAKER';
    throw error;
  }
  if (!env.JUPITER_API_KEY) {
    const error = new Error('Jupiter API key is not configured on the server.');
    error.status = 503;
    error.code = 'JUPITER_NOT_CONFIGURED';
    throw error;
  }

  const url = new URL(JUPITER_ORDER_URL);
  const queryParams = { inputMint, outputMint, amount };
  if (taker) queryParams.taker = taker;
  url.search = new URLSearchParams(queryParams).toString();
  const headers = { accept: 'application/json' };
  if (env.JUPITER_API_KEY) headers['x-api-key'] = env.JUPITER_API_KEY;
  try {
    const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(15000) });
    const payload = await readJson(response);
    const hasQuote = typeof payload.outAmount === 'string' && /^\d+$/.test(payload.outAmount);
    const hasTransaction = typeof payload.transaction === 'string' && payload.transaction.length > 0;
    return {
      status: hasQuote ? 'quote_available' : 'no_quote',
      provider: 'Jupiter Swap API V2',
      requestedAt: new Date().toISOString(),
      inputMint: payload.inputMint || inputMint,
      outputMint: payload.outputMint || outputMint,
      inAmount: payload.inAmount || amount,
      outAmount: hasQuote ? payload.outAmount : null,
      priceImpact: payload.priceImpact ?? null,
      priceImpactPct: payload.priceImpactPct ?? null,
      router: payload.router ?? null,
      routePlan: Array.isArray(payload.routePlan) ? payload.routePlan.map((route) => ({ label: route.swapInfo?.label || null, percent: route.percent ?? null })) : [],
      feeBps: payload.feeBps ?? null,
      feeMint: payload.feeMint ?? null,
      requestId: payload.requestId ?? null,
      transaction: taker && hasTransaction ? payload.transaction : null,
      note: taker
        ? 'Order assembled for wallet review. No transaction has been signed or submitted.'
        : 'Quote only. No wallet was provided and no transaction was built or executed.',
    };
  } catch (error) {
    if (error?.status === 404 || error?.status === 422) {
      return { status: 'no_quote', provider: 'Jupiter Swap API V2', requestedAt: new Date().toISOString(), inputMint, outputMint, inAmount: amount, outAmount: null, routePlan: [], error: error.message, note: 'No quote returned for this exact request. The reason is not diagnosed from this response alone.' };
    }
    throw error;
  }
}

export async function executeJupiterOrder({ signedTransaction, requestId }, { env = process.env, fetchImpl = fetch } = {}) {
  if (typeof signedTransaction !== 'string' || !signedTransaction.trim()) {
    const error = new Error('A base64-encoded signedTransaction is required.');
    error.status = 400;
    error.code = 'INVALID_SIGNED_TRANSACTION';
    throw error;
  }
  if (typeof requestId !== 'string' || !requestId.trim()) {
    const error = new Error('A Jupiter order requestId is required.');
    error.status = 400;
    error.code = 'INVALID_REQUEST_ID';
    throw error;
  }
  if (!env.JUPITER_API_KEY) {
    const error = new Error('Jupiter API key is not configured on the server.');
    error.status = 503;
    error.code = 'JUPITER_NOT_CONFIGURED';
    throw error;
  }
  const response = await fetchImpl(JUPITER_EXECUTE_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', 'x-api-key': env.JUPITER_API_KEY },
    body: JSON.stringify({ signedTransaction: signedTransaction.trim(), requestId: requestId.trim() }),
    signal: AbortSignal.timeout(25000),
  });
  const payload = await readJson(response);
  const rawStatus = String(payload.status || '').toLowerCase();
  const signature = typeof payload.signature === 'string' && payload.signature ? payload.signature : null;
  const status = rawStatus === 'success' ? 'confirmed' : rawStatus === 'failed' ? 'failed' : signature ? 'submitted' : 'unknown';
  return {
    status,
    rawStatus: payload.status || null,
    signature,
    slot: payload.slot ?? null,
    error: payload.error || null,
    explorerUrl: signature ? `https://solscan.io/tx/${signature}` : null,
    executedAt: new Date().toISOString(),
  };
}

export async function getPortfolio(walletAddress, { env = process.env, fetchImpl = fetch } = {}) {
  if (!isSolanaAddress(walletAddress)) {
    const error = new Error('Enter a valid Solana wallet address.');
    error.status = 400;
    error.code = 'INVALID_WALLET';
    throw error;
  }
  const rpcUrl = env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
  const programs = [
    'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
    'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  ];
  const fetches = [
    fetchImpl(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 'exitcheck-sol', method: 'getBalance', params: [walletAddress, { commitment: 'confirmed' }] }), signal: AbortSignal.timeout(12000) }),
    ...programs.map((programId) => fetchImpl(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: `exitcheck-${programId.slice(0, 5)}`, method: 'getTokenAccountsByOwner', params: [walletAddress, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }] }), signal: AbortSignal.timeout(12000) })),
  ];
  const settled = await Promise.allSettled(fetches);
  if (settled[0].status === 'rejected') throw settled[0].reason;
  const balance = await readJson(settled[0].value);
  const lamports = balance?.result?.value;
  if ((typeof lamports !== 'number' && typeof lamports !== 'string') || !/^\d+$/.test(String(lamports))) {
    throw new Error('Solana RPC did not return a valid native SOL balance.');
  }

  const holdings = [];
  const accountFailures = [];
  for (let index = 0; index < programs.length; index += 1) {
    const result = settled[index + 1];
    if (result.status === 'rejected') { accountFailures.push(programs[index]); continue; }
    try {
      const accountPayload = await readJson(result.value);
      const accountList = accountPayload?.result?.value;
      if (!Array.isArray(accountList)) throw new Error('RPC returned no parsed token-account list.');
      for (const item of accountList) {
        const parsed = item?.account?.data?.parsed?.info;
        const tokenAmount = parsed?.tokenAmount;
        const amountAtomic = String(tokenAmount?.amount || '0');
        if (!parsed?.mint || !/^\d+$/.test(amountAtomic) || BigInt(amountAtomic) <= 0n) continue;
        holdings.push({ mint: parsed.mint, amountAtomic, decimals: tokenAmount.decimals, uiAmountString: tokenAmount.uiAmountString || null, tokenAccount: item.pubkey, program: item.account?.owner || programs[index] });
      }
    } catch {
      accountFailures.push(programs[index]);
    }
  }
  const uniqueHoldings = [...new Map(holdings.map((holding) => [holding.tokenAccount, holding])).values()];
  const coverage = accountFailures.length
    ? `Partial coverage: the configured RPC failed to read ${accountFailures.length} of the 2 supported token programs. Returned holdings may be incomplete.`
    : 'Token accounts returned by the configured RPC for the classic SPL Token and Token-2022 programs. This may be incomplete.';
  return {
    walletAddress,
    fetchedAt: new Date().toISOString(),
    solBalanceAtomic: String(lamports),
    holdings: uniqueHoldings.slice(0, 100),
    coverage,
  };
}
