import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getTokenEvidence } from './providers.mjs';
import { isSolanaAddress } from '../../shared/solana-address.mjs';

const DEFAULT_STORE_PATH = path.resolve(process.cwd(), 'backend/data/watches.json');
const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const ALERT_COOLDOWN_MS = 15 * 60 * 1000;

async function readStore(storePath = DEFAULT_STORE_PATH) {
  try {
    const raw = await fs.readFile(storePath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      watches: Array.isArray(parsed.watches) ? parsed.watches : [],
      observations: Array.isArray(parsed.observations) ? parsed.observations : [],
    };
  } catch {
    return { watches: [], observations: [] };
  }
}

async function writeStore(store, storePath = DEFAULT_STORE_PATH) {
  await fs.mkdir(path.dirname(storePath), { recursive: true });
  const tmpPath = `${storePath}.${process.pid}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  await fs.rename(tmpPath, storePath);
}

function isInQuietHours(watch, now = new Date()) {
  const start = watch.quietHoursStart;
  const end = watch.quietHoursEnd;
  if (!Number.isInteger(start) || !Number.isInteger(end)) return false;
  const hour = now.getUTCHours();
  if (start === end) return false;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

export async function listWatchesForWallet(walletAddress, { storePath = DEFAULT_STORE_PATH } = {}) {
  const store = await readStore(storePath);
  const watches = store.watches.filter((item) => item.walletAddress === walletAddress && !item.deletedAt);
  const watchIds = new Set(watches.map((item) => item.id));
  const observations = store.observations.filter((obs) => watchIds.has(obs.watchId)).slice(0, 50);
  return { watches, observations };
}

export async function upsertWatchForWallet(walletAddress, input, { storePath = DEFAULT_STORE_PATH } = {}) {
  const mint = String(input.mint || '').trim();
  if (!isSolanaAddress(mint)) {
    throw Object.assign(new Error('Watch mint is invalid.'), { status: 400, code: 'INVALID_MINT' });
  }
  const thresholdPercent = Number(input.thresholdPercent ?? 20);
  if (!Number.isFinite(thresholdPercent) || thresholdPercent < 1 || thresholdPercent > 95) {
    throw Object.assign(new Error('Threshold percent must be between 1 and 95.'), { status: 400, code: 'INVALID_THRESHOLD' });
  }
  const metric = input.metric === 'price_drop' || input.metric === 'reserve_drop' ? input.metric : 'reserve_drop';
  const expoPushToken = typeof input.expoPushToken === 'string' && input.expoPushToken.startsWith('ExponentPushToken[')
    ? input.expoPushToken.trim()
    : null;

  const store = await readStore(storePath);
  const existing = store.watches.find((item) => item.walletAddress === walletAddress && item.mint === mint && !item.deletedAt);
  const now = new Date().toISOString();

  if (existing) {
    existing.metric = metric;
    existing.thresholdPercent = thresholdPercent;
    existing.paused = Boolean(input.paused ?? existing.paused);
    if (expoPushToken) existing.expoPushToken = expoPushToken;
    if (input.baselinePriceUsd) existing.baselinePriceUsd = String(input.baselinePriceUsd);
    if (input.baselineReserveUsd) existing.baselineReserveUsd = String(input.baselineReserveUsd);
    existing.updatedAt = now;
    await writeStore(store, storePath);
    return existing;
  }

  const watch = {
    id: randomUUID(),
    walletAddress,
    mint,
    name: typeof input.name === 'string' && input.name ? input.name : 'Unlabelled token',
    symbol: typeof input.symbol === 'string' && input.symbol ? input.symbol : 'UNKNOWN',
    metric,
    thresholdPercent,
    baselinePriceUsd: input.baselinePriceUsd ? String(input.baselinePriceUsd) : null,
    baselineReserveUsd: input.baselineReserveUsd ? String(input.baselineReserveUsd) : null,
    lastPriceUsd: input.baselinePriceUsd ? String(input.baselinePriceUsd) : null,
    lastReserveUsd: input.baselineReserveUsd ? String(input.baselineReserveUsd) : null,
    lastStatus: 'available',
    lastCheckedAt: null,
    lastAlertAt: null,
    expoPushToken,
    quietHoursStart: Number.isInteger(input.quietHoursStart) ? input.quietHoursStart : null,
    quietHoursEnd: Number.isInteger(input.quietHoursEnd) ? input.quietHoursEnd : null,
    paused: false,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  store.watches.unshift(watch);
  await writeStore(store, storePath);
  return watch;
}

export async function updateWatchForWallet(walletAddress, id, patch, { storePath = DEFAULT_STORE_PATH } = {}) {
  const store = await readStore(storePath);
  const watch = store.watches.find((item) => item.id === id && item.walletAddress === walletAddress && !item.deletedAt);
  if (!watch) throw Object.assign(new Error('Watch not found.'), { status: 404, code: 'WATCH_NOT_FOUND' });
  if (typeof patch.paused === 'boolean') watch.paused = patch.paused;
  if (patch.thresholdPercent !== undefined) {
    const num = Number(patch.thresholdPercent);
    if (!Number.isFinite(num) || num < 1 || num > 95) {
      throw Object.assign(new Error('Threshold percent must be between 1 and 95.'), { status: 400, code: 'INVALID_THRESHOLD' });
    }
    watch.thresholdPercent = num;
  }
  if (patch.metric === 'price_drop' || patch.metric === 'reserve_drop') watch.metric = patch.metric;
  if (typeof patch.expoPushToken === 'string' && patch.expoPushToken.startsWith('ExponentPushToken[')) {
    watch.expoPushToken = patch.expoPushToken.trim();
  }
  watch.updatedAt = new Date().toISOString();
  await writeStore(store, storePath);
  return watch;
}

export async function deleteWatchForWallet(walletAddress, id, { storePath = DEFAULT_STORE_PATH } = {}) {
  const store = await readStore(storePath);
  const watch = store.watches.find((item) => item.id === id && item.walletAddress === walletAddress && !item.deletedAt);
  if (!watch) throw Object.assign(new Error('Watch not found.'), { status: 404, code: 'WATCH_NOT_FOUND' });
  watch.deletedAt = new Date().toISOString();
  await writeStore(store, storePath);
  return { deleted: true, id };
}

export function checkWatchThreshold(watch, evidence) {
  if (evidence?.market?.status !== 'available') {
    return { triggered: false, reason: null, providerStatus: evidence?.market?.status || 'provider_error' };
  }
  const currentReserve = Number(evidence.market.reserveUsd);
  const baselineReserve = Number(watch.baselineReserveUsd);
  const currentPrice = Number(evidence.market.priceUsd);
  const baselinePrice = Number(watch.baselinePriceUsd);

  if (watch.metric === 'reserve_drop' && Number.isFinite(baselineReserve) && baselineReserve > 0 && Number.isFinite(currentReserve)) {
    const dropPct = ((baselineReserve - currentReserve) / baselineReserve) * 100;
    if (dropPct >= watch.thresholdPercent) {
      return {
        triggered: true,
        providerStatus: 'available',
        reason: `Tracked CoinGecko pool reserve is ${dropPct.toFixed(1)}% lower than your saved baseline.`,
      };
    }
  }
  if (watch.metric === 'price_drop' && Number.isFinite(baselinePrice) && baselinePrice > 0 && Number.isFinite(currentPrice)) {
    const dropPct = ((baselinePrice - currentPrice) / baselinePrice) * 100;
    if (dropPct >= watch.thresholdPercent) {
      return {
        triggered: true,
        providerStatus: 'available',
        reason: `CoinGecko token price is ${dropPct.toFixed(1)}% lower than your saved baseline.`,
      };
    }
  }
  return { triggered: false, reason: null, providerStatus: 'available' };
}

async function sendExpoPush(watch, reason, fetchImpl) {
  if (!watch.expoPushToken) return { status: 'no_push_token' };
  if (isInQuietHours(watch)) return { status: 'quiet_hours' };
  const response = await fetchImpl(EXPO_PUSH_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      to: watch.expoPushToken,
      sound: 'default',
      title: `ExitCheck · ${watch.symbol} threshold`,
      body: `${reason} Tap to inspect a fresh quote.`,
      data: { mint: watch.mint, watchId: watch.id },
    }),
    signal: AbortSignal.timeout(10000),
  });
  return { status: response.ok ? 'sent' : `push_http_${response.status}` };
}

export async function evaluateWatches({ walletAddress = null, env = process.env, fetchImpl = fetch, storePath = DEFAULT_STORE_PATH } = {}) {
  const store = await readStore(storePath);
  const targets = store.watches.filter((item) => !item.deletedAt && !item.paused && (!walletAddress || item.walletAddress === walletAddress));
  const results = [];

  for (const watch of targets) {
    const nowIso = new Date().toISOString();
    let evidence;
    try {
      evidence = await getTokenEvidence(watch.mint, { env, fetchImpl });
    } catch (error) {
      watch.lastStatus = 'provider_error';
      watch.lastCheckedAt = nowIso;
      results.push({ watchId: watch.id, mint: watch.mint, status: 'provider_error', triggered: false, error: error.message });
      continue;
    }

    const evaluation = checkWatchThreshold(watch, evidence);
    watch.lastStatus = evaluation.providerStatus;
    watch.lastCheckedAt = nowIso;
    if (evidence.market.status === 'available') {
      if (evidence.market.priceUsd !== null) watch.lastPriceUsd = String(evidence.market.priceUsd);
      if (evidence.market.reserveUsd !== null) watch.lastReserveUsd = String(evidence.market.reserveUsd);
      if (!watch.baselinePriceUsd && evidence.market.priceUsd !== null) watch.baselinePriceUsd = String(evidence.market.priceUsd);
      if (!watch.baselineReserveUsd && evidence.market.reserveUsd !== null) watch.baselineReserveUsd = String(evidence.market.reserveUsd);
    }

    let pushStatus = 'not_triggered';
    if (evaluation.triggered) {
      const lastAlertMs = watch.lastAlertAt ? new Date(watch.lastAlertAt).getTime() : 0;
      const inCooldown = lastAlertMs > 0 && Date.now() - lastAlertMs < ALERT_COOLDOWN_MS;
      if (inCooldown) {
        pushStatus = 'cooldown_deduped';
      } else {
        watch.lastAlertAt = nowIso;
        try {
          const sent = await sendExpoPush(watch, evaluation.reason, fetchImpl);
          pushStatus = sent.status;
        } catch {
          pushStatus = 'push_error';
        }
        store.observations.unshift({
          id: randomUUID(),
          watchId: watch.id,
          mint: watch.mint,
          symbol: watch.symbol,
          message: evaluation.reason,
          priceUsd: watch.lastPriceUsd,
          reserveUsd: watch.lastReserveUsd,
          providerStatus: evaluation.providerStatus,
          deliveryStatus: pushStatus,
          observedAt: nowIso,
        });
      }
    }
    results.push({ watchId: watch.id, mint: watch.mint, status: evaluation.providerStatus, triggered: evaluation.triggered, pushStatus, reason: evaluation.reason });
  }

  store.observations = store.observations.slice(0, 200);
  await writeStore(store, storePath);
  return { evaluatedAt: new Date().toISOString(), count: results.length, results };
}
