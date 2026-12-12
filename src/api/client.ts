import Constants from 'expo-constants';

export type ProviderStatus = 'available' | 'not_listed' | 'unverified' | 'warning_signal' | 'quote_available' | 'no_quote' | 'provider_error' | 'partial_data' | 'unsupported' | 'not_found';
export type TopPool = {
  id: string | null;
  address: string | null;
  name: string | null;
  dex: string | null;
  createdAt: string | null;
  reserveUsd: string | null;
  volume24hUsd: string | null;
  priceChange24h: string | null;
  txns24hBuys: number | null;
  txns24hSells: number | null;
};
export type TokenEvidence = {
  network: string;
  mint: string;
  fetchedAt: string;
  status: ProviderStatus;
  token: { name: string | null; symbol: string | null; decimals: number | null; imageUrl: string | null };
  chain: { status: ProviderStatus; program: string | null; decimals: number | null; initialized: boolean | null; mintAuthorityPresent: boolean | null; freezeAuthorityPresent: boolean | null; error?: string | null };
  market: { status: ProviderStatus; name: string | null; symbol: string | null; decimals: number | null; imageUrl: string | null; priceUsd: string | null; reserveUsd: string | null; volume24hUsd: string | null; marketCapUsd: string | null; fdvUsd?: string | null; priceChange24h?: string | null; topPoolIds: string[]; sourceUpdatedAt: string | null; error?: string | null };
  pools?: TopPool[];
  info: { status: ProviderStatus; coingeckoId: string | null; gtScore: number | null; websites: string[]; twitterHandle: string | null; description: string | null; error?: string | null };
  attribution: string;
  caveat: string;
};
export type Quote = {
  status: 'quote_available' | 'no_quote'; provider: string; requestedAt: string; inputMint: string; outputMint: string;
  inAmount: string; outAmount: string | null; priceImpact?: string | number | null; priceImpactPct?: string | number | null; router?: string | null;
  routePlan?: { label: string | null; percent: number | null }[]; feeBps?: string | number | null; feeMint?: string | null; requestId?: string | null; transaction?: string | null; error?: string; note?: string;
};
export type SwapExecuteResult = {
  status: 'confirmed' | 'failed' | 'submitted' | 'unknown';
  rawStatus: string | null;
  signature: string | null;
  slot: number | null;
  error: string | null;
  explorerUrl: string | null;
  executedAt: string;
};
export type SyncedWatch = {
  id: string;
  walletAddress: string;
  mint: string;
  name: string;
  symbol: string;
  metric: 'reserve_drop' | 'price_drop';
  thresholdPercent: number;
  baselinePriceUsd: string | null;
  baselineReserveUsd: string | null;
  lastPriceUsd: string | null;
  lastReserveUsd: string | null;
  lastStatus: string;
  lastCheckedAt: string | null;
  lastAlertAt: string | null;
  paused: boolean;
  createdAt: string;
  updatedAt: string;
};
export type WatchObservation = {
  id: string;
  watchId: string;
  mint: string;
  symbol: string;
  message: string;
  priceUsd: string | null;
  reserveUsd: string | null;
  providerStatus: string;
  deliveryStatus: string;
  observedAt: string;
};
export type Portfolio = { walletAddress: string; fetchedAt: string; solBalanceAtomic: string; holdings: { mint: string; amountAtomic: string; decimals: number; uiAmountString: string | null; tokenAccount: string; program: string | null }[]; coverage: string };

const configuredBase = process.env.EXPO_PUBLIC_API_BASE_URL || (Constants.expoConfig?.extra?.apiBaseUrl as string | undefined) || 'http://10.0.2.2:8787';
export const API_BASE_URL = configuredBase.replace(/\/$/, '');

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 18_000);
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers: { accept: 'application/json', ...(options?.body ? { 'content-type': 'application/json' } : {}), ...options?.headers },
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload?.error || `API request failed (${response.status}).`);
    return payload as T;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw new Error('Request timed out. Check your connection and try again.');
    throw error;
  } finally { clearTimeout(timeout); }
}

export const api = {
  token: (mint: string) => request<TokenEvidence>(`/api/token?mint=${encodeURIComponent(mint)}`),
  quote: (inputMint: string, outputMint: string, amount: string) => request<Quote>(`/api/quote?${new URLSearchParams({ inputMint, outputMint, amount })}`),
  portfolio: (walletAddress: string) => request<Portfolio>(`/api/portfolio?walletAddress=${encodeURIComponent(walletAddress)}`),
  createWatchNonce: (walletAddress: string) => request<{ nonce: string; message: string; expiresAt: string }>('/api/watch/nonce', { method: 'POST', body: JSON.stringify({ walletAddress }) }),
  verifyWatchSignature: (walletAddress: string, nonce: string, signature: string) => request<{ status: 'verified'; sessionToken: string; syncStatus: string; note: string }>('/api/watch/verify', { method: 'POST', body: JSON.stringify({ walletAddress, nonce, signature }) }),
  listWatches: (sessionToken: string) => request<{ watches: SyncedWatch[]; observations: WatchObservation[] }>('/api/watches', { headers: { authorization: `Bearer ${sessionToken}` } }),
  upsertWatch: (sessionToken: string, body: { mint: string; name?: string; symbol?: string; metric?: 'reserve_drop' | 'price_drop'; thresholdPercent?: number; baselinePriceUsd?: string | null; baselineReserveUsd?: string | null; expoPushToken?: string | null }) =>
    request<{ watch: SyncedWatch }>('/api/watches', { method: 'POST', headers: { authorization: `Bearer ${sessionToken}` }, body: JSON.stringify(body) }),
  updateWatch: (sessionToken: string, id: string, patch: { paused?: boolean; thresholdPercent?: number; metric?: 'reserve_drop' | 'price_drop'; expoPushToken?: string | null }) =>
    request<{ watch: SyncedWatch }>(`/api/watches/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { authorization: `Bearer ${sessionToken}` }, body: JSON.stringify(patch) }),
  deleteWatch: (sessionToken: string, id: string) =>
    request<{ deleted: boolean; id: string }>(`/api/watches/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { authorization: `Bearer ${sessionToken}` } }),
  evaluateWatches: (sessionToken: string) =>
    request<{ evaluatedAt: string; count: number; results: { watchId: string; mint: string; status: string; triggered: boolean; pushStatus?: string; reason?: string | null }[] }>('/api/watches/evaluate', { method: 'POST', headers: { authorization: `Bearer ${sessionToken}` } }),
  swapOrder: (body: { inputMint: string; outputMint: string; amount: string; taker: string }) =>
    request<Quote>('/api/swap/order', { method: 'POST', body: JSON.stringify(body) }),
  swapExecute: (body: { signedTransaction: string; requestId: string }) =>
    request<SwapExecuteResult>('/api/swap/execute', { method: 'POST', body: JSON.stringify(body) }),
};
