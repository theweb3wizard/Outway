import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Animated, Keyboard, Linking, Modal, Platform, Pressable, RefreshControl,
  ScrollView, StatusBar, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Clipboard from 'expo-clipboard';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { Buffer } from 'buffer';
import { getTransactionCodec } from '@solana/kit';
import { useMobileWallet } from '@wallet-ui/react-native-kit';
import { amountToAtomic, atomicToAmount, differencePercent, percentOfAtomic } from '../../shared/amounts.mjs';
import { isSolanaAddress } from '../../shared/solana-address.mjs';
import {
  api, type Portfolio, type Quote, type SwapExecuteResult, type SyncedWatch,
  type TokenEvidence, type TopPool, type WatchObservation,
} from '../api/client';
import {
  addActivity, addWatch, hasSeenOnboarding, markOnboardingSeen, readActivity, readWatches, saveWatches,
  type ActivityItem, type LocalWatch,
} from '../storage/localStore';
import { SOL_MINT, theme, USDC_MINT } from '../theme';

type WatchSession = { walletAddress: string; sessionToken: string };
type SwapDraft = {
  inputMint: string;
  outputMint: string;
  amountAtomic: string;
  inputLabel: string;
  outputLabel: string;
  estimatedOutLabel: string;
};

const SAMPLE_MINTS = [
  { label: 'JUP', mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' },
  { label: 'BONK', mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' },
  { label: 'USDC', mint: USDC_MINT },
  { label: 'SOL', mint: SOL_MINT },
] as const;

const tabs = [
  { id: 'check', label: 'Check', symbol: '⌕' },
  { id: 'positions', label: 'Positions', symbol: '◈' },
  { id: 'watch', label: 'Watch', symbol: '◎' },
  { id: 'activity', label: 'Activity', symbol: '↗' },
] as const;
type TabId = (typeof tabs)[number]['id'];

type RoundTrip = { buy: Quote; sell: Quote | null; inputAtomic: string; deltaPercent: number | null; fundingSymbol: 'SOL' | 'USDC'; fundingDecimals: number };

function poolAgeLabel(createdAt?: string | null) {
  if (!createdAt) return 'Age unknown';
  const created = new Date(createdAt).getTime();
  if (Number.isNaN(created)) return 'Age unknown';
  const hours = Math.max(0, Math.floor((Date.now() - created) / 3600000));
  if (hours < 24) return `${hours}h old`;
  const days = Math.floor(hours / 24);
  if (days < 365) return `${days}d old`;
  return `${Math.floor(days / 365)}y+ old`;
}
function formatSignedPercent(value?: string | null) {
  if (!value) return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return `${num > 0 ? '+' : ''}${num.toFixed(2)}%`;
}

function formatCompact(value: string | number | null | undefined, currency = false) {
  if (value === null || value === undefined || value === '') return '—';
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  const formatted = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(number);
  return currency ? `$${formatted}` : formatted;
}
function formatPrice(value: string | null | undefined) {
  if (!value) return '—';
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return number < 0.01 ? `$${number.toPrecision(4)}` : `$${number.toLocaleString('en-US', { maximumFractionDigits: 4 })}`;
}
function shortAddress(value: string) { return value.length > 18 ? `${value.slice(0, 7)}…${value.slice(-6)}` : value; }
function timeAgo(value?: string | null) {
  if (!value) return 'Time unavailable';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Time unavailable';
  const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
function getMintFromQr(raw: string) {
  const trimmed = raw.trim();
  const candidate = trimmed.startsWith('solana:') ? trimmed.slice('solana:'.length).split(/[?&]/)[0] : trimmed;
  return isSolanaAddress(candidate) ? candidate : null;
}
function friendlyError(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : String(error || '');
  const lower = raw.toLowerCase();
  if (!raw.trim()) return fallback;
  if (lower.includes('unknownhostexception') || lower.includes('unable to resolve host') || lower.includes('network request failed') || lower.includes('fetch failed')) {
    return 'Cannot reach Outway right now. Check your internet connection and try again.';
  }
  if (lower.includes('aborterror') || lower.includes('timed out') || lower.includes('timeout')) {
    return 'Request took too long. Check your connection and try again.';
  }
  if (lower.includes('cannot send in closed') || lower.includes('websocket')) {
    return 'Your wallet closed the session before approval. Unlock your wallet and tap again.';
  }
  if (lower.includes('cancellationexception') || lower.includes('cancelled') || lower.includes('canceled') || lower.includes('user rejected') || lower.includes('declined')) {
    return 'Request was cancelled in your wallet. Tap again whenever you are ready.';
  }
  if (lower.includes('no wallet') || lower.includes('found no installed wallet') || lower.includes('activitynotfound')) {
    return 'No compatible Solana wallet found on this device. Install Phantom or Solflare and try again.';
  }
  if (lower.includes('java.') || lower.includes('kotlin.') || lower.includes('exception:')) {
    return fallback;
  }
  return raw;
}

export default function ExitCheckApp() {
  const [activeTab, setActiveTab] = useState<TabId>('check');
  const [watches, setWatches] = useState<LocalWatch[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [watchSession, setWatchSession] = useState<WatchSession | null>(null);
  const [syncedWatches, setSyncedWatches] = useState<SyncedWatch[]>([]);
  const [observations, setObservations] = useState<WatchObservation[]>([]);
  const [expoPushToken, setExpoPushToken] = useState<string | null>(null);
  const [swapDraft, setSwapDraft] = useState<SwapDraft | null>(null);
  const [scanVisible, setScanVisible] = useState(false);
  const [onboardingVisible, setOnboardingVisible] = useState(false);
  const [toast, setToast] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const screenTransition = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    screenTransition.setValue(0.6);
    Animated.timing(screenTransition, { toValue: 1, duration: 220, useNativeDriver: true }).start();
  }, [activeTab, screenTransition]);

  useEffect(() => {
    let mounted = true;
    Promise.all([readWatches(), readActivity(), hasSeenOnboarding()]).then(([savedWatches, savedActivity, seen]) => {
      if (mounted) {
        setWatches(savedWatches);
        setActivity(savedActivity);
        if (!seen) setOnboardingVisible(true);
      }
    });
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const mint = response.notification.request.content.data?.mint;
      if (typeof mint === 'string' && isSolanaAddress(mint)) {
        globalThis.__exitCheckPendingMint = mint;
        setActiveTab('check');
      }
    });
    return () => { mounted = false; sub.remove(); if (toastTimer.current) clearTimeout(toastTimer.current); };
  }, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2400);
  }, []);

  const persistWatches = useCallback(async (next: LocalWatch[]) => {
    setWatches(next);
    await saveWatches(next);
  }, []);

  const refreshSyncedWatches = useCallback(async (session: WatchSession | null = watchSession) => {
    if (!session) return;
    try {
      const data = await api.listWatches(session.sessionToken);
      setSyncedWatches(data.watches);
      setObservations(data.observations);
    } catch {
      // Keep local watches intact if session expired or network is offline.
    }
  }, [watchSession]);

  const onVerifiedSession = useCallback(async (walletAddress: string, sessionToken: string) => {
    const nextSession = { walletAddress, sessionToken };
    setWatchSession(nextSession);
    await refreshSyncedWatches(nextSession);
  }, [refreshSyncedWatches]);

  const enablePushAlerts = useCallback(async () => {
    try {
      const existing = await Notifications.getPermissionsAsync();
      let finalStatus = existing.status;
      if (finalStatus !== 'granted') {
        const requested = await Notifications.requestPermissionsAsync();
        finalStatus = requested.status;
      }
      if (finalStatus !== 'granted') {
        showToast('Notification permission was not granted.');
        return null;
      }
      const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
      const tokenData = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
      setExpoPushToken(tokenData.data);
      showToast('Push alerts enabled for synced watches');
      return tokenData.data;
    } catch {
      showToast('Push token unavailable on this build/device');
      return null;
    }
  }, [showToast]);

  const onAddWatch = useCallback(async (token: TokenEvidence) => {
    const next = await addWatch({
      id: `${token.mint}-${Date.now()}`, mint: token.mint,
      name: token.token.name || 'Unlabelled token', symbol: token.token.symbol || 'UNKNOWN',
      addedAt: new Date().toISOString(), paused: false, thresholdPercent: 20,
      lastPriceUsd: token.market.priceUsd, lastCheckedAt: token.fetchedAt,
    });
    setWatches(next);
    if (watchSession) {
      try {
        await api.upsertWatch(watchSession.sessionToken, {
          mint: token.mint,
          name: token.token.name || 'Unlabelled token',
          symbol: token.token.symbol || 'UNKNOWN',
          metric: 'reserve_drop',
          thresholdPercent: 20,
          baselinePriceUsd: token.market.priceUsd,
          baselineReserveUsd: token.market.reserveUsd,
          expoPushToken,
        });
        await refreshSyncedWatches(watchSession);
        showToast('Added to synced & local watchlist');
        return;
      } catch {
        // Fall through to local toast.
      }
    }
    showToast(next.length === watches.length ? 'Already on your watchlist' : 'Added to local watchlist');
  }, [expoPushToken, refreshSyncedWatches, showToast, watchSession, watches.length]);

  const onAddActivity = useCallback(async (item: ActivityItem) => {
    const next = await addActivity(item);
    setActivity(next);
  }, []);

  const onScanned = useCallback((raw: string) => {
    const mint = getMintFromQr(raw);
    setScanVisible(false);
    if (!mint) { showToast('QR did not contain a plain Solana mint address'); return; }
    setActiveTab('check');
    // The Check screen reads this event through a tiny pending-mint channel.
    globalThis.__exitCheckPendingMint = mint;
    showToast('Mint captured. Review the address before checking.');
  }, [showToast]);

  const closeOnboarding = useCallback(() => {
    setOnboardingVisible(false);
    markOnboardingSeen();
  }, []);

  return (
    <View style={styles.appRoot}>
      <View style={styles.statusBarFill} />
      <Header onOpenScan={() => setScanVisible(true)} onOpenOnboarding={() => setOnboardingVisible(true)} />
      <Animated.View style={[styles.screenArea, { opacity: screenTransition, transform: [{ translateY: screenTransition.interpolate({ inputRange: [0.6, 1], outputRange: [7, 0] }) }] }]}>
        {activeTab === 'check' && <CheckScreen onAddWatch={onAddWatch} onAddActivity={onAddActivity} onReviewSwap={setSwapDraft} showToast={showToast} />}
        {activeTab === 'positions' && <PositionsScreen watchSession={watchSession} onVerifiedSession={onVerifiedSession} onReviewSwap={setSwapDraft} showToast={showToast} />}
        {activeTab === 'watch' && (
          <WatchScreen
            watches={watches}
            syncedWatches={syncedWatches}
            observations={observations}
            watchSession={watchSession}
            expoPushToken={expoPushToken}
            onEnablePush={enablePushAlerts}
            onRefreshSynced={() => refreshSyncedWatches()}
            onChange={persistWatches}
            onOpenMint={(mint) => { globalThis.__exitCheckPendingMint = mint; setActiveTab('check'); }}
            showToast={showToast}
          />
        )}
        {activeTab === 'activity' && <ActivityScreen items={activity} />}
      </Animated.View>
      <BottomNavigation activeTab={activeTab} onChange={setActiveTab} />
      {!!toast && <View pointerEvents="none" style={styles.toast}><Text style={styles.toastText}>{toast}</Text></View>}
      <ScannerModal visible={scanVisible} onClose={() => setScanVisible(false)} onScanned={onScanned} />
      <ReviewSwapModal draft={swapDraft} onClose={() => setSwapDraft(null)} onAddActivity={onAddActivity} showToast={showToast} />
      <OnboardingModal visible={onboardingVisible} onClose={closeOnboarding} onGoPositions={() => { closeOnboarding(); setActiveTab('positions'); }} />
    </View>
  );
}

function Header({ onOpenScan, onOpenOnboarding }: { onOpenScan: () => void; onOpenOnboarding: () => void }) {
  return (
    <View style={styles.header}>
      <View style={styles.brandRow}>
        <LinearGradient colors={['#D7FC89', '#91BE44']} style={styles.brandMark}><Text style={styles.brandMarkText}>O</Text></LinearGradient>
        <View><Text style={styles.brandName}>OUTWAY</Text><Text style={styles.brandSub}>SOLANA EXIT LAYER</Text></View>
      </View>
      <View style={styles.headerRight}>
        <Pressable onPress={onOpenOnboarding} style={styles.helpHeaderButton} accessibilityRole="button" accessibilityLabel="How Outway works">
          <Text style={styles.helpHeaderText}>?</Text>
        </Pressable>
        <Pressable onPress={onOpenScan} style={styles.scanHeaderButton} accessibilityRole="button" accessibilityLabel="Scan token QR code">
          <Text style={styles.scanHeaderIcon}>▦</Text><Text style={styles.scanHeaderText}>SCAN</Text>
        </Pressable>
      </View>
    </View>
  );
}

function BottomNavigation({ activeTab, onChange }: { activeTab: TabId; onChange: (tab: TabId) => void }) {
  return (
    <View style={styles.bottomNav}>
      {tabs.map((tab) => {
        const active = activeTab === tab.id;
        return (
          <Pressable key={tab.id} onPress={() => { Keyboard.dismiss(); onChange(tab.id); }} style={styles.navItem} accessibilityRole="tab" accessibilityState={{ selected: active }}>
            <Text style={[styles.navIcon, active && styles.navIconActive]}>{tab.symbol}</Text>
            <Text style={[styles.navLabel, active && styles.navLabelActive]}>{tab.label}</Text>
            {active && <View style={styles.navActiveDot} />}
          </Pressable>
        );
      })}
    </View>
  );
}

function CheckScreen({ onAddWatch, onAddActivity, onReviewSwap, showToast }: {
  onAddWatch: (token: TokenEvidence) => void;
  onAddActivity: (item: ActivityItem) => void;
  onReviewSwap: (draft: SwapDraft) => void;
  showToast: (message: string) => void;
}) {
  const { account } = useMobileWallet();
  const [mint, setMint] = useState('');
  const [token, setToken] = useState<TokenEvidence | null>(null);
  const [loading, setLoading] = useState(false);
  const [amount, setAmount] = useState('0.1');
  const [fundingAsset, setFundingAsset] = useState<'SOL' | 'USDC'>('SOL');
  const [roundTrip, setRoundTrip] = useState<RoundTrip | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [error, setError] = useState('');
  const [quoteError, setQuoteError] = useState('');
  const [copied, setCopied] = useState(false);
  const fade = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(fade, { toValue: 1, duration: 540, useNativeDriver: true }).start();
  }, [fade]);

  useEffect(() => {
    const pending = globalThis.__exitCheckPendingMint;
    if (typeof pending === 'string' && isSolanaAddress(pending)) {
      setMint(pending);
      globalThis.__exitCheckPendingMint = undefined;
    }
  });

  const fetchToken = useCallback(async (value = mint) => {
    Keyboard.dismiss();
    const candidate = value.trim();
    if (!isSolanaAddress(candidate)) { setError('That does not look like a valid Solana mint. Paste the full address, not a ticker or website.'); return; }
    setLoading(true); setError(''); setQuoteError(''); setToken(null); setRoundTrip(null);
    try {
      const evidence = await api.token(candidate);
      setToken(evidence);
      setMint(candidate);
      await onAddActivity({ id: `check-${Date.now()}`, type: 'check', title: evidence.token.symbol || 'Token check', detail: shortAddress(candidate), createdAt: new Date().toISOString(), status: evidence.status });
    } catch (requestError) {
      setError(friendlyError(requestError, 'Could not load token details right now. Please try again.'));
    } finally { setLoading(false); }
  }, [mint, onAddActivity]);

  const pasteMint = useCallback(async () => {
    const clipboardText = await Clipboard.getStringAsync();
    setMint(clipboardText.trim());
    showToast('Clipboard pasted. Verify the mint before checking.');
  }, [showToast]);

  const runRehearsal = useCallback(async () => {
    if (!token || token.chain.decimals === null && token.market.decimals === null) {
      setQuoteError('Token decimals are unavailable, so Outway cannot safely size this request.'); return;
    }
    const tokenDecimals = token.chain.decimals ?? token.market.decimals ?? 0;
    const fundingMint = fundingAsset === 'SOL' ? SOL_MINT : USDC_MINT;
    const fundingDecimals = fundingAsset === 'SOL' ? 9 : 6;
    if (token.mint === fundingMint) {
      setQuoteError(`Target mint is already ${fundingAsset}. Switch funding asset to rehearse a route.`); return;
    }
    let inputAtomic: string;
    try { inputAtomic = amountToAtomic(amount, fundingDecimals); }
    catch (amountError) { setQuoteError(amountError instanceof Error ? amountError.message : `Enter a valid ${fundingAsset} amount.`); return; }
    setQuoting(true); setQuoteError(''); setRoundTrip(null);
    try {
      const buy = await api.quote(fundingMint, token.mint, inputAtomic);
      if (buy.status !== 'quote_available' || !buy.outAmount) {
        setRoundTrip({ buy, sell: null, inputAtomic, deltaPercent: null, fundingSymbol: fundingAsset, fundingDecimals });
        await onAddActivity({ id: `quote-${Date.now()}`, type: 'quote', title: 'Buy quote unavailable', detail: `${amount} ${fundingAsset} → ${token.token.symbol || shortAddress(token.mint)}`, createdAt: new Date().toISOString(), status: 'no_quote' });
        return;
      }
      const sell = await api.quote(token.mint, fundingMint, buy.outAmount);
      const deltaPercent = sell.status === 'quote_available' && sell.outAmount ? differencePercent(inputAtomic, sell.outAmount) : null;
      setRoundTrip({ buy, sell, inputAtomic, deltaPercent, fundingSymbol: fundingAsset, fundingDecimals });
      await onAddActivity({ id: `quote-${Date.now()}`, type: 'quote', title: 'Buy / reverse quote', detail: `${amount} ${fundingAsset} → ${atomicToAmount(buy.outAmount, tokenDecimals, 6)} ${token.token.symbol || 'tokens'}`, createdAt: new Date().toISOString(), status: sell.status === 'quote_available' ? 'quote_available' : 'partial_data' });
    } catch (quoteRequestError) {
      setQuoteError(friendlyError(quoteRequestError, 'Could not fetch a quote right now. Please try again.'));
    } finally { setQuoting(false); }
  }, [amount, fundingAsset, onAddActivity, token]);

  const tokenDecimals = token?.chain.decimals ?? token?.market.decimals ?? null;
  const title = token?.token.name || token?.token.symbol || 'Token evidence';

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      <Animated.View style={{ opacity: fade, transform: [{ translateY: fade.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }] }}>
        <View style={styles.heroTopline}><View style={styles.liveDot} /><Text style={styles.eyebrow}>THE TOKEN IS THE MINT</Text><Text style={styles.eyebrowRight}>01 / 04</Text></View>
        <Text style={styles.heroTitle}>Know the mint.{"\n"}<Text style={styles.heroAccent}>Price the exit.</Text></Text>
        <Text style={styles.heroCopy}>Check the exact asset, inspect live market evidence, and rehearse a route for the amount that matters.</Text>
        <View style={styles.heroFoot}><Text style={styles.heroFootText}>NO SAFETY SCORE</Text><View style={styles.heroFootLine} /><Text style={styles.heroFootText}>NO EXIT GUARANTEE</Text></View>
      </Animated.View>

      <Panel style={styles.inputPanel}>
        <View style={styles.sectionHeadRow}><View><Text style={styles.panelEyebrow}>01 — TOKEN IDENTIFIER</Text><Text style={styles.panelTitle}>Enter a mint address</Text></View><Text style={styles.networkPill}>SOLANA · MAINNET</Text></View>
        <TextInput
          value={mint}
          onChangeText={(value) => { setMint(value); setError(''); }}
          placeholder="Paste token mint address…"
          placeholderTextColor={theme.subtle}
          autoCapitalize="none" autoCorrect={false} spellCheck={false}
          style={styles.mintInput}
          returnKeyType="go" onSubmitEditing={() => fetchToken()}
          accessibilityLabel="Token mint address"
        />
        <View style={styles.inputActions}>
          <Pressable onPress={pasteMint} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>↧  Paste</Text></Pressable>
          <Pressable onPress={() => fetchToken()} disabled={loading} style={[styles.primaryButton, loading && styles.disabledButton]}>
            {loading ? <ActivityIndicator color={theme.bg} size="small" /> : <Text style={styles.primaryButtonText}>Check token  ↗</Text>}
          </Pressable>
        </View>
        {!!error && <InlineMessage tone="danger" text={error} />}
        <View style={styles.sampleRow}>
          <Text style={styles.sampleLabel}>QUICK EXAMPLES:</Text>
          {SAMPLE_MINTS.map((item) => (
            <Pressable key={item.label} onPress={() => { setMint(item.mint); setError(''); }} style={styles.sampleChip}>
              <Text style={styles.sampleChipText}>{item.label}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.helperText}>Only the full mint identifies an asset. A name, ticker, image, or QR label can be copied.</Text>
      </Panel>

      {loading && <LoadingCard label="Resolving mint and querying market sources…" />}

      {token && (
        <>
          <View style={styles.sectionHeading}><Text style={styles.panelEyebrow}>02 — EVIDENCE SNAPSHOT</Text><Text style={styles.sectionHeadingMeta}>Updated {timeAgo(token.fetchedAt)}</Text></View>
          <Panel style={styles.tokenCard}>
            <View style={styles.tokenTitleRow}>
              <View style={styles.tokenGlyph}><Text style={styles.tokenGlyphText}>{(token.token.symbol || '◎').slice(0, 1).toUpperCase()}</Text></View>
              <View style={styles.tokenTitleBlock}><Text style={styles.tokenName}>{title}</Text><Text style={styles.tokenSymbol}>{token.token.symbol ? `$${token.token.symbol}` : 'SYMBOL NOT INDEXED'}</Text></View>
              <StatusPill label={token.market.status === 'available' ? 'INDEXED' : token.market.status === 'not_listed' ? 'NOT LISTED' : token.market.status.toUpperCase().replace('_', ' ')} tone={token.market.status === 'available' ? 'good' : token.market.status === 'not_listed' ? 'neutral' : 'warn'} />
            </View>
            <View style={styles.addressRow}><Text style={styles.addressText}>{shortAddress(token.mint)}</Text><Pressable onPress={async () => { await Clipboard.setStringAsync(token.mint); setCopied(true); showToast('Full mint copied'); setTimeout(() => setCopied(false), 1600); }}><Text style={styles.copyText}>{copied ? 'COPIED ✓' : 'COPY MINT ↗'}</Text></Pressable></View>
            <View style={styles.metricGrid}>
              <Metric label="PRICE / USD" value={formatPrice(token.market.priceUsd)} />
              <Metric label="POOL RESERVE" value={formatCompact(token.market.reserveUsd, true)} />
              <Metric label="24H VOLUME" value={formatCompact(token.market.volume24hUsd, true)} />
            </View>
            {(formatSignedPercent(token.market.priceChange24h) || token.market.fdvUsd || token.market.marketCapUsd) && (
              <View style={styles.subMetricRow}>
                {formatSignedPercent(token.market.priceChange24h) && (
                  <Text style={[styles.subMetricText, Number(token.market.priceChange24h) < 0 ? styles.negText : styles.posText]}>
                    24h {formatSignedPercent(token.market.priceChange24h)}
                  </Text>
                )}
                {token.market.marketCapUsd && Number(token.market.marketCapUsd) > 0 ? (
                  <Text style={styles.subMetricMuted}>MCap {formatCompact(token.market.marketCapUsd, true)}</Text>
                ) : token.market.fdvUsd ? (
                  <Text style={styles.subMetricMuted}>FDV {formatCompact(token.market.fdvUsd, true)}</Text>
                ) : null}
              </View>
            )}
            <Text style={styles.attribution}>Data provided by CoinGecko</Text>
          </Panel>

          <PoolsPanel pools={token.pools || []} />

          <Panel style={styles.evidencePanel}>
            <View style={styles.sectionHeadRow}><Text style={styles.panelTitle}>What the sources say</Text><Text style={styles.panelEyebrow}>NO COMPOSITE SCORE</Text></View>
            <EvidenceRow label="Mint account" value={token.chain.status === 'available' ? 'Found on Solana' : token.chain.status === 'not_found' ? 'Account not found' : 'Could not verify'} tone={token.chain.status === 'available' ? 'good' : 'warn'} />
            <EvidenceRow label="Token program" value={token.chain.program ? shortAddress(token.chain.program) : 'Not available'} />
            <EvidenceRow label="Decimals" value={tokenDecimals === null ? 'Not available' : String(tokenDecimals)} />
            <EvidenceRow label="Mint authority" value={token.chain.mintAuthorityPresent === null ? 'Unknown' : token.chain.mintAuthorityPresent ? 'Present' : 'Not present'} tone={token.chain.mintAuthorityPresent ? 'warn' : 'neutral'} />
            <EvidenceRow label="Freeze authority" value={token.chain.freezeAuthorityPresent === null ? 'Unknown' : token.chain.freezeAuthorityPresent ? 'Present' : 'Not present'} tone={token.chain.freezeAuthorityPresent ? 'warn' : 'neutral'} />
            <EvidenceRow label="CoinGecko indexing" value={token.market.status === 'available' ? 'Token record returned' : token.market.status === 'not_listed' ? 'No indexed token record' : 'Source unavailable'} tone={token.market.status === 'available' ? 'good' : 'warn'} />
            <Text style={styles.disclaimerText}>A provider listing, an authority field, or a returned quote is not an endorsement. Missing data is not proof of maliciousness.</Text>
            {(token.market.error || token.chain.error || token.info.error) ? <InlineMessage tone="warn" text={[token.market.error, token.chain.error, token.info.error].filter(Boolean).join(' · ')} /> : null}
          </Panel>

          <Panel style={styles.quotePanel}>
            <View style={styles.sectionHeadRow}><View><Text style={styles.panelEyebrow}>03 — AMOUNT-SPECIFIC ROUTE</Text><Text style={styles.panelTitle}>Rehearse a buy</Text></View><StatusPill label="QUOTE ONLY" tone="neutral" /></View>
            <Text style={styles.helperText}>Choose SOL or USDC and an exact amount. Outway requests a buy quote, then a separate reverse quote for the exact token amount returned.</Text>
            <View style={styles.fundingToggleRow}>
              {(['SOL', 'USDC'] as const).map((asset) => (
                <Pressable key={asset} onPress={() => { setFundingAsset(asset); setRoundTrip(null); setQuoteError(''); }} style={[styles.fundingChip, fundingAsset === asset && styles.fundingChipActive]}>
                  <Text style={[styles.fundingChipText, fundingAsset === asset && styles.fundingChipTextActive]}>{asset}</Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.amountEntryRow}><View style={styles.amountInputWrap}><TextInput value={amount} onChangeText={setAmount} keyboardType="decimal-pad" style={styles.amountInput} placeholder={fundingAsset === 'SOL' ? '0.1' : '25'} placeholderTextColor={theme.subtle} /><Text style={styles.amountUnit}>{fundingAsset}</Text></View><Pressable onPress={runRehearsal} disabled={quoting} style={[styles.quoteButton, quoting && styles.disabledButton]}>{quoting ? <ActivityIndicator size="small" color={theme.bg} /> : <Text style={styles.primaryButtonText}>Get route ↗</Text>}</Pressable></View>
            {!!quoteError && <InlineMessage tone="danger" text={quoteError} />}
            {roundTrip && (
              <RoundTripCard
                result={roundTrip}
                tokenSymbol={token.token.symbol || 'TOKEN'}
                tokenDecimals={tokenDecimals ?? 0}
                walletConnected={Boolean(account?.address)}
                onReviewBuy={() => {
                  if (roundTrip.buy.status !== 'quote_available' || !roundTrip.buy.outAmount) return;
                  const outFormatted = atomicToAmount(roundTrip.buy.outAmount, tokenDecimals ?? 0, 6);
                  onReviewSwap({
                    inputMint: roundTrip.buy.inputMint,
                    outputMint: roundTrip.buy.outputMint,
                    amountAtomic: roundTrip.inputAtomic,
                    inputLabel: `${amount} ${roundTrip.fundingSymbol}`,
                    outputLabel: token.token.symbol || shortAddress(token.mint),
                    estimatedOutLabel: `${outFormatted} ${token.token.symbol || 'tokens'}`,
                  });
                }}
              />
            )}
            <Text style={styles.quoteFootnote}>Quotes can change, expire, or fail before execution. No transaction is created or sent here.</Text>
          </Panel>

          <Pressable onPress={() => onAddWatch(token)} style={styles.watchCta}>
            <View><Text style={styles.watchCtaTitle}>Keep an eye on this mint</Text><Text style={styles.watchCtaSub}>Save a local watch and compare future checks.</Text></View><Text style={styles.watchCtaArrow}>＋</Text>
          </Pressable>
        </>
      )}
      <View style={styles.bottomNote}><Text style={styles.bottomNoteMark}>OW</Text><Text style={styles.bottomNoteText}>Evidence, not verdicts. Estimates, not promises.</Text></View>
    </ScrollView>
  );
}

function quoteMeta(quote: Quote) {
  const route = quote.routePlan?.map((part) => part.label).filter((label): label is string => Boolean(label)).join(' → ') || quote.router || 'Route details unavailable';
  const impactValue = quote.priceImpact !== null && quote.priceImpact !== undefined
    ? Number(quote.priceImpact)
    : quote.priceImpactPct !== null && quote.priceImpactPct !== undefined ? Number(quote.priceImpactPct) * 100 : null;
  const impact = impactValue !== null && Number.isFinite(impactValue) ? `impact ${impactValue.toFixed(2)}%` : null;
  const fee = quote.feeBps !== null && quote.feeBps !== undefined ? `fee ${quote.feeBps} bps` : null;
  return [quote.provider, route, impact, fee, timeAgo(quote.requestedAt)].filter(Boolean).join(' · ');
}

function PoolsPanel({ pools }: { pools: TopPool[] }) {
  return (
    <Panel style={styles.poolsPanel}>
      <View style={styles.sectionHeadRow}>
        <View>
          <Text style={styles.panelEyebrow}>02B — LIQUIDITY POOLS & AGE</Text>
          <Text style={styles.panelTitle}>Indexed DEX pools</Text>
        </View>
        <Text style={styles.attributionInline}>Data provided by CoinGecko</Text>
      </View>
      {pools.length ? (
        pools.map((pool, index) => {
          const buys = pool.txns24hBuys ?? 0;
          const sells = pool.txns24hSells ?? 0;
          const totalTxns = buys + sells;
          const buyPct = totalTxns > 0 ? Math.round((buys / totalTxns) * 100) : null;
          return (
            <View key={pool.id || pool.address || String(index)} style={[styles.poolRow, index === 0 && styles.poolRowFirst]}>
              <View style={styles.poolTopRow}>
                <Text style={styles.poolName}>{pool.name || 'Pool'}</Text>
                <Text style={styles.poolBadge}>{(pool.dex || 'DEX').toUpperCase()} · {poolAgeLabel(pool.createdAt)}</Text>
              </View>
              <View style={styles.poolMetricsRow}>
                <Text style={styles.poolMetricText}>Reserve {formatCompact(pool.reserveUsd, true)}</Text>
                <Text style={styles.poolMetricText}>24h Vol {formatCompact(pool.volume24hUsd, true)}</Text>
                {totalTxns > 0 && <Text style={styles.poolMetricText}>{buys}B / {sells}S</Text>}
              </View>
              {buyPct !== null && (
                <View style={styles.txnBarTrack}>
                  <View style={[styles.txnBarBuy, { width: `${buyPct}%` }]} />
                </View>
              )}
            </View>
          );
        })
      ) : (
        <Text style={styles.helperText}>No indexed pool breakdown returned by CoinGecko for this mint.</Text>
      )}
    </Panel>
  );
}

function RoundTripCard({ result, tokenSymbol, tokenDecimals, walletConnected, onReviewBuy }: {
  result: RoundTrip; tokenSymbol: string; tokenDecimals: number; walletConnected: boolean; onReviewBuy: () => void;
}) {
  const buy = result.buy;
  const sell = result.sell;
  const buyOut = buy.outAmount ? atomicToAmount(buy.outAmount, tokenDecimals, 6) : null;
  const sellOut = sell?.outAmount ? atomicToAmount(sell.outAmount, result.fundingDecimals, 6) : null;
  const isNegative = result.deltaPercent !== null && result.deltaPercent < 0;
  return (
    <View style={styles.roundTripBox}>
      <View style={styles.quoteStep}><View style={styles.stepDot}><Text style={styles.stepDotText}>A</Text></View><View style={styles.quoteStepBody}><Text style={styles.quoteStepLabel}>BUY ESTIMATE</Text><Text style={styles.quoteStepValue}>{buyOut ? `${Number(buyOut).toLocaleString('en-US', { maximumFractionDigits: 6 })} ${tokenSymbol}` : 'No quote returned'}</Text><Text style={styles.quoteStepMeta}>{quoteMeta(buy)}</Text></View><StatusPill label={buy.status === 'quote_available' ? 'ROUTE' : 'NO ROUTE'} tone={buy.status === 'quote_available' ? 'good' : 'warn'} /></View>
      <View style={styles.quoteConnector}><View style={styles.quoteConnectorLine} /></View>
      <View style={styles.quoteStep}><View style={[styles.stepDot, styles.stepDotAlt]}><Text style={styles.stepDotText}>B</Text></View><View style={styles.quoteStepBody}><Text style={styles.quoteStepLabel}>INDEPENDENT REVERSE QUOTE</Text><Text style={styles.quoteStepValue}>{sellOut ? `${Number(sellOut).toLocaleString('en-US', { maximumFractionDigits: 6 })} ${result.fundingSymbol}` : 'No reverse quote returned'}</Text><Text style={styles.quoteStepMeta}>{sell ? quoteMeta(sell) : 'Not requested because buy quote was unavailable'}</Text></View><StatusPill label={sell?.status === 'quote_available' ? 'ROUTE' : 'UNKNOWN'} tone={sell?.status === 'quote_available' ? 'good' : 'warn'} /></View>
      {result.deltaPercent !== null && <View style={styles.roundTripDelta}><Text style={styles.roundTripDeltaLabel}>ESTIMATED ROUND-TRIP DIFFERENCE</Text><Text style={[styles.roundTripDeltaValue, { color: isNegative ? theme.warning : theme.success }]}>{result.deltaPercent > 0 ? '+' : ''}{result.deltaPercent.toFixed(2)}%</Text></View>}
      {buy.status === 'quote_available' && walletConnected && (
        <Pressable onPress={onReviewBuy} style={styles.reviewSwapBtn}>
          <Text style={styles.reviewSwapBtnText}>Review buy swap in wallet  →</Text>
        </Pressable>
      )}
      <Text style={styles.quoteFootnote}>Two separate requests. The comparison is not a realized loss or a promise of future sellability; all unrepresented fees and execution changes may affect the outcome.</Text>
    </View>
  );
}

function PositionsScreen({ watchSession, onVerifiedSession, onReviewSwap, showToast }: {
  watchSession: WatchSession | null;
  onVerifiedSession: (walletAddress: string, sessionToken: string) => Promise<void>;
  onReviewSwap: (draft: SwapDraft) => void;
  showToast: (message: string) => void;
}) {
  const { account, connect, disconnect, signMessages } = useMobileWallet();
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [loading, setLoading] = useState(false);
  const [signing, setSigning] = useState(false);
  const [walletError, setWalletError] = useState('');
  const [syncMessage, setSyncMessage] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const walletAddress = account?.address ? String(account.address) : '';

  const refresh = useCallback(async () => {
    if (!walletAddress) return;
    setLoading(true); setWalletError('');
    try { setPortfolio(await api.portfolio(walletAddress)); }
    catch (error) { setWalletError(friendlyError(error, 'Could not read wallet holdings. Please try again.')); }
    finally { setLoading(false); setRefreshing(false); }
  }, [walletAddress]);

  useEffect(() => { if (walletAddress) refresh(); else setPortfolio(null); }, [walletAddress, refresh]);

  const connectWallet = async () => {
    setWalletError('');
    try { await connect(); }
    catch (error) { setWalletError(friendlyError(error, 'Could not connect to your wallet. Unlock it and try again.')); }
  };

  const signForWatch = async () => {
    if (!walletAddress) return;
    setSigning(true); setWalletError(''); setSyncMessage('');
    try {
      const nonce = await api.createWatchNonce(walletAddress);
      const signed = await signMessages(new TextEncoder().encode(nonce.message));
      const signatureBytes = Array.isArray(signed) ? signed[0] : signed;
      const signature = Buffer.from(signatureBytes as Uint8Array).toString('base64');
      const verification = await api.verifyWatchSignature(walletAddress, nonce.nonce, signature);
      await onVerifiedSession(walletAddress, verification.sessionToken);
      setSyncMessage('Wallet signature verified. Synced Exit Watch is now active for this session.');
      showToast('Synced Exit Watch enabled');
    } catch (error) {
      setWalletError(friendlyError(error, 'Could not verify wallet signature. Unlock your wallet and try again.'));
    } finally { setSigning(false); }
  };

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); refresh(); }} tintColor={theme.accent} />} showsVerticalScrollIndicator={false}>
      <ScreenTitle eyebrow="WALLET-AWARE VIEW" title="Your positions" subtitle="Read supported public token accounts. Exit estimates are always requested for an exact amount." />
      {!walletAddress ? (
        <Panel style={styles.walletConnectCard}>
          <View style={styles.walletGlyph}><Text style={styles.walletGlyphText}>◈</Text></View>
          <Text style={styles.walletTitle}>Connect your Solana wallet</Text>
          <Text style={styles.walletDescription}>Outway reads your public address and supported token accounts. Connection does not give the app custody or permission to move funds.</Text>
          <Pressable onPress={connectWallet} style={styles.fullWidthPrimaryButton}><Text style={styles.primaryButtonText}>Connect with MWA  ↗</Text></Pressable>
          <Text style={styles.mutedCenter}>Works with Phantom or Solflare on Android. Tip: unlock your wallet first for the smoothest popup.</Text>
        </Panel>
      ) : (
        <>
          <Panel style={styles.walletCard}>
            <View style={styles.sectionHeadRow}><View><Text style={styles.panelEyebrow}>CONNECTED ACCOUNT</Text><Text style={styles.walletAddress}>{shortAddress(walletAddress)}</Text></View><StatusPill label="CONNECTED" tone="good" /></View>
            <View style={styles.addressRow}><Text style={styles.helperText}>Public address · Wallet account</Text><Pressable onPress={() => disconnect().catch(() => undefined)}><Text style={styles.copyText}>DISCONNECT</Text></Pressable></View>
          </Panel>
          <Panel style={styles.holdingsPanel}>
            <View style={styles.sectionHeadRow}><Text style={styles.panelTitle}>Supported holdings</Text><Pressable onPress={() => { setRefreshing(true); refresh(); }}><Text style={styles.copyText}>REFRESH ↻</Text></Pressable></View>
            {loading ? <LoadingCard label="Reading token accounts from Solana RPC…" compact /> : portfolio ? (
              <>
                <View style={styles.solBalance}><Text style={styles.panelEyebrow}>NATIVE SOL BALANCE</Text><Text style={styles.solBalanceValue}>{Number(atomicToAmount(portfolio.solBalanceAtomic, 9, 5)).toLocaleString('en-US', { maximumFractionDigits: 5 })} <Text style={styles.solBalanceUnit}>SOL</Text></Text></View>
                {portfolio.holdings.length ? portfolio.holdings.map((holding) => (
                  <PositionHolding key={holding.tokenAccount} holding={holding} onReviewSwap={onReviewSwap} />
                )) : <EmptyState title="No supported token accounts found" body="This address returned no non-zero accounts for the token programs queried." />}
                <Text style={styles.disclaimerText}>{portfolio.coverage}</Text>
              </>
            ) : <Text style={styles.helperText}>No portfolio response yet.</Text>}
          </Panel>
          <Panel style={styles.signPanel}>
            <Text style={styles.panelEyebrow}>SEEKER · ENABLE SYNCED EXIT WATCH</Text><Text style={styles.panelTitle}>{watchSession ? 'Synced Watch Active' : 'Prove wallet ownership'}</Text>
            <Text style={styles.helperText}>Sign a one-time, human-readable nonce to authorize account-bound watch alerts. This is not a transaction and cannot move funds.</Text>
            <Pressable onPress={signForWatch} disabled={signing} style={[styles.secondaryWideButton, signing && styles.disabledButton]}>{signing ? <ActivityIndicator color={theme.accent} /> : <Text style={styles.secondaryWideButtonText}>{watchSession ? 'Re-verify ownership message  ↗' : 'Sign ownership message  ↗'}</Text>}</Pressable>
            {!!syncMessage && <InlineMessage tone="good" text={syncMessage} />}
          </Panel>
        </>
      )}
      {!!walletError && <InlineMessage tone="danger" text={walletError} />}
      <View style={styles.bottomNote}><Text style={styles.bottomNoteMark}>OW</Text><Text style={styles.bottomNoteText}>Holdings may be incomplete. No private keys or seed phrases are requested.</Text></View>
    </ScrollView>
  );
}

function PositionHolding({ holding, onReviewSwap }: { holding: Portfolio['holdings'][number]; onReviewSwap: (draft: SwapDraft) => void }) {
  const [portion, setPortion] = useState<25 | 50 | 100>(100);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const amount = atomicToAmount(holding.amountAtomic, holding.decimals, 6);
  const requestExitQuote = async () => {
    setLoading(true); setError(''); setQuote(null);
    try {
      const amountAtomic = percentOfAtomic(holding.amountAtomic, portion);
      if (amountAtomic === '0') throw new Error('This portion is too small to represent in the token’s atomic units.');
      setQuote(await api.quote(holding.mint, SOL_MINT, amountAtomic));
    } catch (requestError) {
      setError(friendlyError(requestError, 'Could not fetch an exit quote right now. Please try again.'));
    } finally { setLoading(false); }
  };
  return (
    <View style={styles.positionHoldingCard}>
      <View style={styles.holdingRow}>
        <View style={styles.tokenGlyphSmall}><Text style={styles.tokenGlyphTextSmall}>◈</Text></View>
        <View style={styles.holdingMain}><Text style={styles.holdingMint}>{shortAddress(holding.mint)}</Text><Text style={styles.holdingMeta}>{holding.decimals} decimals · {shortAddress(holding.program || '')}</Text></View>
        <Text style={styles.holdingAmount}>{Number(amount).toLocaleString('en-US', { maximumFractionDigits: 5 })}</Text>
      </View>
      <View style={styles.positionQuoteHead}><Text style={styles.panelEyebrow}>POSITION EXIT ESTIMATE</Text><Text style={styles.positionQuoteAmount}>Check a portion of this holding</Text></View>
      <View style={styles.positionPortions}>
        {([25, 50, 100] as const).map((value) => (
          <Pressable key={value} onPress={() => { setPortion(value); setQuote(null); setError(''); }} style={[styles.positionPortion, portion === value && styles.positionPortionActive]}><Text style={[styles.positionPortionText, portion === value && styles.positionPortionTextActive]}>{value}%</Text></Pressable>
        ))}
        <Pressable onPress={requestExitQuote} disabled={loading} style={[styles.positionQuoteButton, loading && styles.disabledButton]}>{loading ? <ActivityIndicator color={theme.bg} size="small" /> : <Text style={styles.primaryButtonText}>Quote exit ↗</Text>}</Pressable>
      </View>
      {!!error && <InlineMessage tone="warn" text={error} />}
      {quote && (
        <View style={styles.positionQuoteResult}>
          <Text style={styles.positionQuoteResultLabel}>{quote.status === 'quote_available' ? 'CURRENT INDICATIVE OUTPUT' : 'NO ROUTE RETURNED'}</Text>
          <Text style={styles.positionQuoteResultValue}>{quote.status === 'quote_available' && quote.outAmount ? `${atomicToAmount(quote.outAmount, 9, 6)} SOL` : 'No quote for this amount right now'}</Text>
          <Text style={styles.positionQuoteResultMeta}>Jupiter Swap API V2 · {timeAgo(quote.requestedAt)} · Estimate only</Text>
          {quote.status === 'quote_available' && quote.outAmount && (
            <Pressable
              onPress={() => onReviewSwap({
                inputMint: holding.mint,
                outputMint: SOL_MINT,
                amountAtomic: percentOfAtomic(holding.amountAtomic, portion),
                inputLabel: `${portion}% (${atomicToAmount(percentOfAtomic(holding.amountAtomic, portion), holding.decimals, 5)} ${shortAddress(holding.mint)})`,
                outputLabel: 'SOL',
                estimatedOutLabel: `${atomicToAmount(quote.outAmount!, 9, 6)} SOL`,
              })}
              style={styles.reviewSwapBtn}
            >
              <Text style={styles.reviewSwapBtnText}>Review exit swap in wallet  →</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

function WatchScreen({ watches, syncedWatches, observations, watchSession, expoPushToken, onEnablePush, onRefreshSynced, onChange, onOpenMint, showToast }: {
  watches: LocalWatch[];
  syncedWatches: SyncedWatch[];
  observations: WatchObservation[];
  watchSession: WatchSession | null;
  expoPushToken: string | null;
  onEnablePush: () => Promise<string | null>;
  onRefreshSynced: () => Promise<void>;
  onChange: (watches: LocalWatch[]) => void;
  onOpenMint: (mint: string) => void;
  showToast: (message: string) => void;
}) {
  const [filter, setFilter] = useState<'all' | 'active' | 'paused'>('all');
  const [evaluating, setEvaluating] = useState(false);
  const visible = watches.filter((watch) => filter === 'all' || (filter === 'active' ? !watch.paused : watch.paused));
  const toggle = (id: string) => onChange(watches.map((watch) => watch.id === id ? { ...watch, paused: !watch.paused } : watch));
  const remove = (id: string) => Alert.alert('Remove watch?', 'This removes the local watch from this device.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => onChange(watches.filter((watch) => watch.id !== id)) }]);

  const runEvaluate = async () => {
    if (!watchSession) return;
    setEvaluating(true);
    try {
      const res = await api.evaluateWatches(watchSession.sessionToken);
      await onRefreshSynced();
      const triggered = res.results.filter((r) => r.triggered).length;
      showToast(triggered ? `${triggered} threshold alert(s) recorded` : `Checked ${res.count} synced watch(es)`);
    } catch (error) {
      showToast(friendlyError(error, 'Could not check watch thresholds right now.'));
    } finally { setEvaluating(false); }
  };

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
      <ScreenTitle eyebrow="OBSERVE WHAT YOU HOLD" title="Watchlist" subtitle="Track CoinGecko reserve/price baselines locally or sync with your verified wallet for push alerts." />
      <Panel style={styles.watchInfoPanel}>
        <View style={styles.sectionHeadRow}>
          <View>
            <Text style={styles.panelEyebrow}>SYNC & PUSH ALERTS</Text>
            <Text style={styles.panelTitle}>{watchSession ? 'Synced Watch Active' : 'Local-only mode'}</Text>
          </View>
          <StatusPill label={expoPushToken ? 'PUSH READY' : watchSession ? 'SYNCED' : 'LOCAL'} tone={watchSession ? 'good' : 'neutral'} />
        </View>
        {watchSession ? (
          <View style={styles.syncActionsRow}>
            {!expoPushToken && (
              <Pressable onPress={onEnablePush} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>Enable push alerts</Text></Pressable>
            )}
            <Pressable onPress={runEvaluate} disabled={evaluating} style={[styles.primaryButton, evaluating && styles.disabledButton]}>
              {evaluating ? <ActivityIndicator size="small" color={theme.bg} /> : <Text style={styles.primaryButtonText}>Check thresholds now  ↻</Text>}
            </Pressable>
          </View>
        ) : (
          <Text style={styles.helperText}>Connect and sign the ownership message in the Positions tab to sync watches and receive push alerts.</Text>
        )}
      </Panel>

      {syncedWatches.length > 0 && (
        <>
          <View style={styles.sectionHeading}><Text style={styles.panelEyebrow}>SYNCED SERVER WATCHES ({syncedWatches.length})</Text><Text style={styles.sectionHeadingMeta}>Data provided by CoinGecko</Text></View>
          {syncedWatches.map((sw) => (
            <Panel key={sw.id} style={styles.watchCard}>
              <View style={styles.sectionHeadRow}>
                <View style={styles.watchTitleWrap}><Text style={styles.watchName}>{sw.name}</Text><Text style={styles.watchSymbol}>${sw.symbol} · {sw.metric === 'reserve_drop' ? 'Reserve' : 'Price'} -{sw.thresholdPercent}%</Text></View>
                <StatusPill label={sw.paused ? 'PAUSED' : sw.lastStatus.toUpperCase().replace('_', ' ')} tone={sw.paused ? 'neutral' : sw.lastStatus === 'available' ? 'good' : 'warn'} />
              </View>
              <Text style={styles.watchMint}>{shortAddress(sw.mint)}</Text>
              <View style={styles.watchMetaRow}><Text style={styles.watchMeta}>Reserve {formatCompact(sw.lastReserveUsd, true)}</Text><Text style={styles.watchMeta}>{sw.lastPriceUsd ? formatPrice(sw.lastPriceUsd) : 'No price'}</Text></View>
              <View style={styles.watchActions}>
                <Pressable onPress={() => onOpenMint(sw.mint)}><Text style={styles.copyText}>OPEN IN CHECK ↗</Text></Pressable>
                <View style={styles.watchActionSpacer} />
                <Pressable onPress={async () => { if (!watchSession) return; await api.updateWatch(watchSession.sessionToken, sw.id, { paused: !sw.paused }); await onRefreshSynced(); }}><Text style={styles.secondaryAction}>{sw.paused ? 'RESUME' : 'PAUSE'}</Text></Pressable>
                <Pressable onPress={async () => { if (!watchSession) return; await api.deleteWatch(watchSession.sessionToken, sw.id); await onRefreshSynced(); }}><Text style={styles.dangerAction}>DELETE</Text></Pressable>
              </View>
            </Panel>
          ))}
        </>
      )}

      {observations.length > 0 && (
        <>
          <View style={styles.sectionHeading}><Text style={styles.panelEyebrow}>RECENT THRESHOLD ALERTS</Text><Text style={styles.sectionHeadingMeta}>{observations.length} recorded</Text></View>
          {observations.slice(0, 5).map((obs) => (
            <Pressable key={obs.id} onPress={() => onOpenMint(obs.mint)} style={styles.observationCard}>
              <View style={styles.sectionHeadRow}><Text style={styles.watchSymbol}>${obs.symbol}</Text><Text style={styles.activityTime}>{timeAgo(obs.observedAt)} · {obs.deliveryStatus}</Text></View>
              <Text style={styles.helperText}>{obs.message}</Text>
            </Pressable>
          ))}
        </>
      )}

      <View style={styles.filterRow}>{(['all', 'active', 'paused'] as const).map((item) => <Pressable key={item} onPress={() => setFilter(item)} style={[styles.filterChip, filter === item && styles.filterChipActive]}><Text style={[styles.filterChipText, filter === item && styles.filterChipTextActive]}>{item.toUpperCase()}</Text></Pressable>)}</View>
      {visible.length ? visible.map((watch) => (
        <Panel key={watch.id} style={styles.watchCard}>
          <View style={styles.sectionHeadRow}><View style={styles.watchTitleWrap}><Text style={styles.watchName}>{watch.name}</Text><Text style={styles.watchSymbol}>${watch.symbol}</Text></View><StatusPill label={watch.paused ? 'PAUSED' : 'LOCAL'} tone={watch.paused ? 'neutral' : 'good'} /></View>
          <Text style={styles.watchMint}>{shortAddress(watch.mint)}</Text>
          <View style={styles.watchMetaRow}><Text style={styles.watchMeta}>Last check {timeAgo(watch.lastCheckedAt)}</Text><Text style={styles.watchMeta}>{watch.lastPriceUsd ? formatPrice(watch.lastPriceUsd) : 'No price'}</Text></View>
          <View style={styles.watchActions}><Pressable onPress={() => onOpenMint(watch.mint)}><Text style={styles.copyText}>OPEN IN CHECK ↗</Text></Pressable><View style={styles.watchActionSpacer} /><Pressable onPress={() => toggle(watch.id)}><Text style={styles.secondaryAction}>{watch.paused ? 'RESUME' : 'PAUSE'}</Text></Pressable><Pressable onPress={() => remove(watch.id)}><Text style={styles.dangerAction}>REMOVE</Text></Pressable></View>
        </Panel>
      )) : <EmptyState title={watches.length ? 'No watches in this filter' : 'Your watchlist is empty'} body="Check a token first, then save its mint here to keep a local record and compare it later." />}
    </ScrollView>
  );
}

function ReviewSwapModal({ draft, onClose, onAddActivity, showToast }: {
  draft: SwapDraft | null;
  onClose: () => void;
  onAddActivity: (item: ActivityItem) => Promise<void>;
  showToast: (message: string) => void;
}) {
  const { account, signTransactions } = useMobileWallet();
  const [stage, setStage] = useState<'review' | 'ordering' | 'signing' | 'executing' | 'done' | 'error'>('review');
  const [errorText, setErrorText] = useState('');
  const [result, setResult] = useState<SwapExecuteResult | null>(null);

  useEffect(() => {
    if (draft) { setStage('review'); setErrorText(''); setResult(null); }
  }, [draft]);

  if (!draft) return null;

  const approveInWallet = async () => {
    const taker = account?.address ? String(account.address) : '';
    if (!taker) { setErrorText('Connect your wallet first.'); setStage('error'); return; }
    try {
      setStage('ordering'); setErrorText('');
      const order = await api.swapOrder({
        inputMint: draft.inputMint,
        outputMint: draft.outputMint,
        amount: draft.amountAtomic,
        taker,
      });
      if (!order.transaction || !order.requestId) {
        throw new Error(order.error || 'Jupiter did not return an unsigned transaction for this order.');
      }
      setStage('signing');
      const codec = getTransactionCodec();
      const unsignedTx = codec.decode(Buffer.from(order.transaction, 'base64'));
      const signedTx = await signTransactions(unsignedTx);
      const signedBase64 = Buffer.from(codec.encode(signedTx)).toString('base64');

      setStage('executing');
      const execResult = await api.swapExecute({ signedTransaction: signedBase64, requestId: order.requestId });
      setResult(execResult);
      setStage('done');
      await onAddActivity({
        id: `swap-${Date.now()}`,
        type: 'swap',
        title: `Swap ${draft.inputLabel} → ${draft.outputLabel}`,
        detail: execResult.signature ? shortAddress(execResult.signature) : 'Submitted',
        createdAt: new Date().toISOString(),
        status: execResult.status,
      });
      if (execResult.status === 'confirmed') showToast('Swap confirmed on Solana');
    } catch (err) {
      setStage('error');
      setErrorText(friendlyError(err, 'Swap was cancelled or could not be completed. No funds were moved automatically.'));
    }
  };

  const busy = stage === 'ordering' || stage === 'signing' || stage === 'executing';

  return (
    <Modal visible={Boolean(draft)} transparent animationType="slide" onRequestClose={busy ? undefined : onClose}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <View style={styles.sectionHeadRow}>
            <View><Text style={styles.panelEyebrow}>USER-APPROVED SWAP</Text><Text style={styles.panelTitle}>Review in wallet</Text></View>
            {!busy && <Pressable onPress={onClose}><Text style={styles.scannerClose}>CLOSE ×</Text></Pressable>}
          </View>
          <View style={styles.swapSummaryBox}>
            <EvidenceRow label="From" value={draft.inputLabel} />
            <EvidenceRow label="To" value={draft.outputLabel} />
            <EvidenceRow label="Estimated output" value={draft.estimatedOutLabel} tone="good" />
            <EvidenceRow label="Route provider" value="Jupiter Swap API V2" />
          </View>
          <Text style={styles.disclaimerText}>A fresh transaction is built for your wallet to inspect and sign. Outway never signs or retries automatically.</Text>

          {stage === 'ordering' && <LoadingCard label="Assembling fresh Jupiter V2 order…" compact />}
          {stage === 'signing' && <LoadingCard label="Waiting for approval in your wallet…" compact />}
          {stage === 'executing' && <LoadingCard label="Submitting signed transaction…" compact />}
          {stage === 'error' && <InlineMessage tone="danger" text={errorText} />}
          {stage === 'done' && result && (
            <View style={styles.swapResultBox}>
              <StatusPill label={result.status.toUpperCase()} tone={result.status === 'confirmed' ? 'good' : 'warn'} />
              <Text style={styles.helperText}>
                {result.status === 'confirmed' ? 'Transaction confirmed on Solana.' : result.error || `Transaction status: ${result.status}. Check explorer before retrying.`}
              </Text>
              {result.explorerUrl && (
                <Pressable onPress={() => Linking.openURL(result.explorerUrl!)}>
                  <Text style={styles.copyText}>VIEW ON SOLSCAN ↗</Text>
                </Pressable>
              )}
            </View>
          )}

          {stage !== 'done' && (
            <Pressable onPress={approveInWallet} disabled={busy} style={[styles.fullWidthPrimaryButton, busy && styles.disabledButton]}>
              {busy ? <ActivityIndicator color={theme.bg} size="small" /> : <Text style={styles.primaryButtonText}>Open in wallet to approve  ↗</Text>}
            </Pressable>
          )}
        </View>
      </View>
    </Modal>
  );
}

function ActivityScreen({ items }: { items: ActivityItem[] }) {
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
      <ScreenTitle eyebrow="YOUR DECISION TRAIL" title="Activity" subtitle="A local record of token checks and route estimates. Quote snapshots are not trade fills." />
      {items.length ? items.map((item) => (
        <View key={item.id} style={styles.activityRow}><View style={styles.activityIcon}><Text style={styles.activityIconText}>{item.type === 'check' ? '⌕' : '↗'}</Text></View><View style={styles.activityMain}><Text style={styles.activityTitle}>{item.title}</Text><Text style={styles.activityDetail}>{item.detail}</Text><Text style={styles.activityTime}>{timeAgo(item.createdAt)}</Text></View><StatusPill label={item.status.replaceAll('_', ' ').toUpperCase()} tone={item.status === 'available' || item.status === 'quote_available' ? 'good' : 'warn'} /></View>
      )) : <EmptyState title="Nothing recorded yet" body="Your next mint check or quote rehearsal will appear here. This history is stored locally on this device." />}
      <View style={styles.bottomNote}><Text style={styles.bottomNoteMark}>OW</Text><Text style={styles.bottomNoteText}>A quote is an observation, not an execution.</Text></View>
    </ScrollView>
  );
}

function ScannerModal({ visible, onClose, onScanned }: { visible: boolean; onClose: () => void; onScanned: (raw: string) => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const [handled, setHandled] = useState(false);
  useEffect(() => { if (visible) setHandled(false); }, [visible]);
  useEffect(() => { if (visible && !permission?.granted && permission?.canAskAgain) requestPermission(); }, [visible, permission?.granted, permission?.canAskAgain, requestPermission]);
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.scannerRoot}>
        <View style={styles.scannerHeader}><Pressable onPress={onClose}><Text style={styles.scannerClose}>CLOSE ×</Text></Pressable><Text style={styles.scannerTitle}>Scan a mint QR</Text><Text style={styles.eyebrow}>CAMERA IS ONLY USED ON THIS SCREEN</Text></View>
        {permission?.granted ? (
          <View style={styles.cameraFrame}><CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={handled ? undefined : ({ data }) => { setHandled(true); onScanned(data); }} /><View style={styles.scanGuide} /><Text style={styles.cameraHint}>Place a token mint QR inside the frame</Text></View>
        ) : (
          <View style={styles.cameraPermission}><Text style={styles.cameraPermissionIcon}>▦</Text><Text style={styles.walletTitle}>Camera permission needed</Text><Text style={styles.helperText}>Allow camera access only to scan a QR. You can still paste a mint address manually.</Text><Pressable onPress={requestPermission} style={styles.fullWidthPrimaryButton}><Text style={styles.primaryButtonText}>Allow camera</Text></Pressable></View>
        )}
      </View>
    </Modal>
  );
}

function OnboardingModal({ visible, onClose, onGoPositions }: { visible: boolean; onClose: () => void; onGoPositions: () => void }) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <View style={styles.sectionHeadRow}>
            <View style={styles.brandRow}>
              <LinearGradient colors={['#D7FC89', '#91BE44']} style={styles.brandMark}><Text style={styles.brandMarkText}>O</Text></LinearGradient>
              <View><Text style={styles.brandName}>OUTWAY</Text><Text style={styles.brandSub}>SOLANA EXIT LAYER</Text></View>
            </View>
            <Pressable onPress={onClose}><Text style={styles.scannerClose}>SKIP ×</Text></Pressable>
          </View>
          <Text style={styles.panelTitle}>Know your way out before you go in.</Text>
          <Text style={styles.helperText}>Names and tickers can be copied. Outway pairs exact-mint chain facts, CoinGecko pool depth, and amount-specific Jupiter quotes.</Text>
          <View style={styles.onboardingSteps}>
            <View style={styles.onboardingStep}><Text style={styles.onboardingNum}>01</Text><View style={styles.onboardingBody}><Text style={styles.onboardingTitle}>Check any mint (no wallet needed)</Text><Text style={styles.helperText}>Paste or scan a Solana mint to see pool age, liquidity, authorities, and buy/reverse quotes.</Text></View></View>
            <View style={styles.onboardingStep}><Text style={styles.onboardingNum}>02</Text><View style={styles.onboardingBody}><Text style={styles.onboardingTitle}>Watch & get threshold alerts</Text><Text style={styles.helperText}>Connect via MWA and sign a message to sync reserve/price drop push alerts.</Text></View></View>
            <View style={styles.onboardingStep}><Text style={styles.onboardingNum}>03</Text><View style={styles.onboardingBody}><Text style={styles.onboardingTitle}>Act deliberately</Text><Text style={styles.helperText}>Review 25%/50%/100% exit quotes and approve swaps directly in your wallet.</Text></View></View>
          </View>
          <View style={styles.inputActions}>
            <Pressable onPress={onGoPositions} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>Connect wallet</Text></Pressable>
            <Pressable onPress={onClose} style={styles.primaryButton}><Text style={styles.primaryButtonText}>Start checking  →</Text></Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function ScreenTitle({ eyebrow, title, subtitle }: { eyebrow: string; title: string; subtitle: string }) {
  return <View style={styles.screenTitleWrap}><Text style={styles.panelEyebrow}>{eyebrow}</Text><Text style={styles.screenTitle}>{title}</Text><Text style={styles.screenSubtitle}>{subtitle}</Text></View>;
}
function Panel({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) { return <View style={[styles.panel, style]}>{children}</View>; }
function Metric({ label, value }: { label: string; value: string }) { return <View style={styles.metric}><Text style={styles.metricLabel}>{label}</Text><Text style={styles.metricValue}>{value}</Text></View>; }
function EvidenceRow({ label, value, tone = 'neutral' }: { label: string; value: string; tone?: 'good' | 'warn' | 'neutral' }) {
  return <View style={styles.evidenceRow}><Text style={styles.evidenceLabel}>{label}</Text><View style={styles.evidenceValueWrap}><View style={[styles.evidenceBullet, tone === 'good' && styles.bulletGood, tone === 'warn' && styles.bulletWarn]} /><Text style={styles.evidenceValue}>{value}</Text></View></View>;
}
function StatusPill({ label, tone }: { label: string; tone: 'good' | 'warn' | 'neutral' }) {
  return <View style={[styles.statusPill, tone === 'good' ? styles.statusGood : tone === 'warn' ? styles.statusWarn : styles.statusNeutral]}><Text style={[styles.statusPillText, tone === 'good' ? styles.statusGoodText : tone === 'warn' ? styles.statusWarnText : styles.statusNeutralText]}>{label}</Text></View>;
}
function InlineMessage({ tone, text }: { tone: 'danger' | 'warn' | 'good'; text: string }) {
  return <View style={[styles.inlineMessage, tone === 'danger' ? styles.inlineDanger : tone === 'good' ? styles.inlineGood : styles.inlineWarn]}><Text style={styles.inlineMessageText}>{text}</Text></View>;
}
function LoadingCard({ label, compact = false }: { label: string; compact?: boolean }) {
  return <View style={[styles.loadingCard, compact && styles.loadingCompact]}><ActivityIndicator color={theme.accent} /><Text style={styles.loadingText}>{label}</Text></View>;
}
function EmptyState({ title, body }: { title: string; body: string }) {
  return <View style={styles.emptyState}><Text style={styles.emptyGlyph}>◌</Text><Text style={styles.emptyTitle}>{title}</Text><Text style={styles.emptyBody}>{body}</Text></View>;
}

const styles = StyleSheet.create({
  appRoot: { flex: 1, backgroundColor: theme.bg },
  statusBarFill: { height: Platform.OS === 'android' ? (StatusBar.currentHeight || 24) : 8, backgroundColor: theme.bg },
  header: { height: 66, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: theme.border, backgroundColor: theme.bg },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  brandMark: { width: 34, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  brandMarkText: { color: '#10170A', fontWeight: '900', fontSize: 20, letterSpacing: -1 },
  brandName: { color: theme.text, fontSize: 12, letterSpacing: 2.3, fontWeight: '900' },
  brandSub: { color: theme.subtle, fontSize: 8, letterSpacing: 1.2, marginTop: 3 },
  scanHeaderButton: { flexDirection: 'row', gap: 7, alignItems: 'center', paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border },
  scanHeaderIcon: { color: theme.accent, fontSize: 15 }, scanHeaderText: { color: theme.text, fontSize: 9, letterSpacing: 1.3, fontWeight: '800' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  helpHeaderButton: { width: 34, height: 34, borderRadius: 10, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, alignItems: 'center', justifyContent: 'center' },
  helpHeaderText: { color: theme.muted, fontSize: 13, fontWeight: '800' },
  onboardingSteps: { gap: 10, marginVertical: 4 },
  onboardingStep: { flexDirection: 'row', gap: 11, backgroundColor: '#0B1118', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: theme.border },
  onboardingNum: { color: theme.accent, fontSize: 11, fontWeight: '900', marginTop: 2 },
  onboardingBody: { flex: 1, gap: 3 },
  onboardingTitle: { color: theme.text, fontSize: 12, fontWeight: '800' },
  screenArea: { flex: 1 }, scroll: { flex: 1 }, scrollContent: { paddingHorizontal: 18, paddingTop: 23, paddingBottom: 30, gap: 14 },
  heroTopline: { flexDirection: 'row', alignItems: 'center', marginBottom: 14, gap: 7 }, liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: theme.accent },
  eyebrow: { color: theme.accent, fontSize: 9, letterSpacing: 1.9, fontWeight: '800' }, eyebrowRight: { marginLeft: 'auto', color: theme.subtle, fontSize: 9, letterSpacing: 1.2 },
  heroTitle: { color: theme.text, fontSize: 37, lineHeight: 41, fontWeight: '800', letterSpacing: -1.4 }, heroAccent: { color: theme.accent },
  heroCopy: { marginTop: 12, maxWidth: 320, color: theme.muted, fontSize: 13, lineHeight: 21 },
  heroFoot: { marginTop: 18, flexDirection: 'row', alignItems: 'center', gap: 10 }, heroFootText: { color: theme.subtle, fontSize: 8, letterSpacing: 1.2, fontWeight: '800' }, heroFootLine: { height: 1, width: 25, backgroundColor: theme.border },
  panel: { backgroundColor: theme.surface, borderRadius: 17, borderWidth: 1, borderColor: theme.border, padding: 16 }, inputPanel: { marginTop: 4 },
  sectionHeadRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }, panelEyebrow: { color: theme.accent, fontSize: 8, letterSpacing: 1.45, fontWeight: '800' }, panelTitle: { color: theme.text, fontSize: 16, fontWeight: '700', marginTop: 5, letterSpacing: -0.2 },
  networkPill: { color: theme.blue, fontSize: 8, letterSpacing: 1, fontWeight: '800', paddingHorizontal: 8, paddingVertical: 6, backgroundColor: 'rgba(138,168,255,0.09)', borderRadius: 6 },
  mintInput: { marginTop: 16, backgroundColor: '#0B1118', color: theme.text, borderWidth: 1, borderColor: 'rgba(177,198,217,0.17)', borderRadius: 10, height: 52, paddingHorizontal: 13, fontSize: 12, letterSpacing: 0.15 },
  inputActions: { flexDirection: 'row', gap: 9, marginTop: 10 }, secondaryButton: { borderWidth: 1, borderColor: theme.border, borderRadius: 10, paddingHorizontal: 14, height: 46, justifyContent: 'center' }, secondaryButtonText: { color: theme.text, fontSize: 12, fontWeight: '700' }, primaryButton: { flex: 1, height: 46, borderRadius: 10, backgroundColor: theme.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 15 }, fullWidthPrimaryButton: { width: '100%', height: 46, borderRadius: 10, backgroundColor: theme.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 15 }, primaryButtonText: { color: '#10160A', fontSize: 12, fontWeight: '900', letterSpacing: 0.15 }, disabledButton: { opacity: 0.55 }, helperText: { color: theme.muted, fontSize: 11, lineHeight: 17 },
  panelFootnote: { color: theme.subtle, fontSize: 9 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 7 }, sectionHeadingMeta: { color: theme.subtle, fontSize: 9 },
  tokenCard: { padding: 15 }, tokenTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 11 }, tokenGlyph: { width: 40, height: 40, borderRadius: 13, backgroundColor: '#1B2A21', borderWidth: 1, borderColor: 'rgba(199,243,107,0.22)', alignItems: 'center', justifyContent: 'center' }, tokenGlyphText: { color: theme.accent, fontWeight: '900', fontSize: 18 }, tokenTitleBlock: { flex: 1 }, tokenName: { color: theme.text, fontSize: 16, fontWeight: '800' }, tokenSymbol: { color: theme.muted, fontSize: 10, letterSpacing: 1, marginTop: 3 },
  addressRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, paddingTop: 11, borderTopWidth: 1, borderTopColor: theme.border, gap: 10 }, addressText: { color: theme.subtle, fontSize: 10, letterSpacing: 0.3 }, copyText: { color: theme.accent, fontSize: 9, letterSpacing: 1.1, fontWeight: '900' },
  statusPill: { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 5, borderWidth: 1 }, statusGood: { backgroundColor: 'rgba(168,226,139,0.09)', borderColor: 'rgba(168,226,139,0.2)' }, statusWarn: { backgroundColor: 'rgba(244,196,107,0.09)', borderColor: 'rgba(244,196,107,0.2)' }, statusNeutral: { backgroundColor: 'rgba(142,155,168,0.08)', borderColor: 'rgba(142,155,168,0.16)' }, statusPillText: { fontSize: 8, letterSpacing: 0.8, fontWeight: '900' }, statusGoodText: { color: theme.success }, statusWarnText: { color: theme.warning }, statusNeutralText: { color: theme.muted },
  metricGrid: { flexDirection: 'row', gap: 5, marginTop: 17, paddingTop: 13, borderTopWidth: 1, borderTopColor: theme.border }, metric: { flex: 1 }, metricLabel: { color: theme.subtle, fontSize: 7, letterSpacing: 0.95, fontWeight: '800' }, metricValue: { color: theme.text, fontSize: 14, fontWeight: '700', marginTop: 7 }, attribution: { color: theme.subtle, fontSize: 8, marginTop: 13, textAlign: 'right' },
  evidencePanel: { gap: 11 }, evidenceRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4, gap: 12 }, evidenceLabel: { color: theme.muted, fontSize: 11 }, evidenceValueWrap: { flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 1 }, evidenceBullet: { width: 5, height: 5, borderRadius: 3, backgroundColor: theme.subtle }, bulletGood: { backgroundColor: theme.success }, bulletWarn: { backgroundColor: theme.warning }, evidenceValue: { color: theme.text, fontSize: 10, fontWeight: '600', textAlign: 'right' }, disclaimerText: { color: theme.subtle, fontSize: 9, lineHeight: 14, marginTop: 3 },
  quotePanel: { gap: 12 }, amountEntryRow: { flexDirection: 'row', gap: 8, marginTop: 3 }, amountInputWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', height: 48, borderWidth: 1, borderColor: theme.border, borderRadius: 10, backgroundColor: '#0B1118', paddingHorizontal: 12 }, amountInput: { flex: 1, color: theme.text, fontSize: 16, fontWeight: '700', paddingVertical: 0 }, amountUnit: { color: theme.muted, fontWeight: '800', fontSize: 10, letterSpacing: 1 }, quoteButton: { backgroundColor: theme.accent, borderRadius: 10, paddingHorizontal: 15, justifyContent: 'center', alignItems: 'center', minWidth: 118 }, quoteFootnote: { color: theme.subtle, fontSize: 9, lineHeight: 14 },
  roundTripBox: { backgroundColor: '#0B1118', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: theme.border, marginTop: 1 }, quoteStep: { flexDirection: 'row', alignItems: 'center', gap: 9 }, stepDot: { width: 25, height: 25, borderRadius: 8, backgroundColor: 'rgba(199,243,107,0.1)', alignItems: 'center', justifyContent: 'center' }, stepDotAlt: { backgroundColor: 'rgba(138,168,255,0.12)' }, stepDotText: { color: theme.accent, fontWeight: '900', fontSize: 10 }, quoteStepBody: { flex: 1 }, quoteStepLabel: { color: theme.subtle, fontSize: 8, letterSpacing: 1, fontWeight: '800' }, quoteStepValue: { color: theme.text, fontSize: 13, fontWeight: '800', marginTop: 4 }, quoteStepMeta: { color: theme.subtle, fontSize: 8, marginTop: 3 }, quoteConnector: { height: 17, marginLeft: 12, justifyContent: 'center' }, quoteConnectorLine: { height: 12, borderLeftWidth: 1, borderColor: theme.border }, roundTripDelta: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 13, paddingTop: 12, borderTopColor: theme.border, borderTopWidth: 1 }, roundTripDeltaLabel: { color: theme.subtle, fontSize: 8, letterSpacing: 1, fontWeight: '800' }, roundTripDeltaValue: { fontSize: 17, fontWeight: '900' },
  watchCta: { borderWidth: 1, borderColor: 'rgba(199,243,107,0.25)', backgroundColor: 'rgba(199,243,107,0.055)', borderRadius: 14, padding: 15, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, watchCtaTitle: { color: theme.text, fontSize: 13, fontWeight: '800' }, watchCtaSub: { color: theme.muted, fontSize: 10, marginTop: 4 }, watchCtaArrow: { color: theme.accent, fontSize: 23 },
  bottomNote: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, paddingVertical: 12, marginTop: 3 }, bottomNoteMark: { color: theme.accent, fontSize: 9, fontWeight: '900', letterSpacing: 1 }, bottomNoteText: { color: theme.subtle, fontSize: 9 },
  inlineMessage: { borderRadius: 8, padding: 10, marginTop: 9, borderWidth: 1 }, inlineDanger: { borderColor: 'rgba(241,139,139,0.2)', backgroundColor: 'rgba(241,139,139,0.07)' }, inlineWarn: { borderColor: 'rgba(244,196,107,0.2)', backgroundColor: 'rgba(244,196,107,0.07)' }, inlineGood: { borderColor: 'rgba(168,226,139,0.2)', backgroundColor: 'rgba(168,226,139,0.07)' }, inlineMessageText: { color: theme.text, fontSize: 10, lineHeight: 15 },
  loadingCard: { flexDirection: 'row', alignItems: 'center', gap: 11, padding: 15, backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1, borderRadius: 12 }, loadingCompact: { paddingHorizontal: 0, borderWidth: 0, backgroundColor: 'transparent' }, loadingText: { color: theme.muted, fontSize: 10, flex: 1 },
  screenTitleWrap: { paddingTop: 5, paddingBottom: 9 }, screenTitle: { color: theme.text, fontSize: 31, fontWeight: '800', letterSpacing: -1, marginTop: 9 }, screenSubtitle: { color: theme.muted, fontSize: 12, lineHeight: 19, marginTop: 8, maxWidth: 340 },
  walletConnectCard: { alignItems: 'center', padding: 22, gap: 12 }, walletGlyph: { width: 57, height: 57, borderRadius: 18, backgroundColor: '#1B2A21', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(199,243,107,0.2)' }, walletGlyphText: { color: theme.accent, fontSize: 27 }, walletTitle: { color: theme.text, fontSize: 18, fontWeight: '800', textAlign: 'center' }, walletDescription: { color: theme.muted, textAlign: 'center', fontSize: 11, lineHeight: 18, marginBottom: 5 }, mutedCenter: { color: theme.subtle, fontSize: 9, lineHeight: 14, textAlign: 'center', marginTop: 4 },
  walletCard: { gap: 8 }, walletAddress: { color: theme.text, fontSize: 17, fontWeight: '800', marginTop: 6 }, holdingsPanel: { gap: 12 }, positionHoldingCard: { borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 6, paddingBottom: 9 }, positionQuoteHead: { marginLeft: 39, marginTop: 5 }, positionQuoteAmount: { color: theme.muted, fontSize: 9, marginTop: 4 }, positionPortions: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 39, marginTop: 9 }, positionPortion: { paddingHorizontal: 12, height: 34, borderRadius: 8, justifyContent: 'center', borderWidth: 1, borderColor: theme.border }, positionPortionActive: { borderColor: 'rgba(199,243,107,0.35)', backgroundColor: 'rgba(199,243,107,0.09)' }, positionPortionText: { color: theme.subtle, fontSize: 9, fontWeight: '800' }, positionPortionTextActive: { color: theme.accent }, positionQuoteButton: { flex: 1, height: 34, borderRadius: 8, backgroundColor: theme.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 7 }, positionQuoteResult: { marginLeft: 39, marginTop: 9, padding: 11, borderRadius: 9, backgroundColor: '#0B1118', borderWidth: 1, borderColor: theme.border }, positionQuoteResultLabel: { color: theme.subtle, fontSize: 8, fontWeight: '800', letterSpacing: 0.9 }, positionQuoteResultValue: { color: theme.text, fontSize: 16, fontWeight: '900', marginTop: 5 }, positionQuoteResultMeta: { color: theme.subtle, fontSize: 8, marginTop: 4 }, solBalance: { backgroundColor: '#0B1118', borderRadius: 11, padding: 13 }, solBalanceValue: { color: theme.text, fontSize: 24, fontWeight: '800', marginTop: 7 }, solBalanceUnit: { color: theme.accent, fontSize: 12 }, holdingRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderTopWidth: 1, borderTopColor: theme.border }, tokenGlyphSmall: { width: 29, height: 29, backgroundColor: '#18241C', borderRadius: 9, justifyContent: 'center', alignItems: 'center' }, tokenGlyphTextSmall: { color: theme.accent, fontSize: 13 }, holdingMain: { flex: 1 }, holdingMint: { color: theme.text, fontSize: 11, fontWeight: '700' }, holdingMeta: { color: theme.subtle, fontSize: 8, marginTop: 3 }, holdingAmount: { color: theme.text, fontSize: 11, fontWeight: '800' }, signPanel: { gap: 10 }, secondaryWideButton: { height: 45, borderRadius: 10, borderWidth: 1, borderColor: 'rgba(199,243,107,0.3)', backgroundColor: 'rgba(199,243,107,0.06)', justifyContent: 'center', alignItems: 'center' }, secondaryWideButtonText: { color: theme.accent, fontWeight: '800', fontSize: 11 },
  filterRow: { flexDirection: 'row', gap: 8 }, filterChip: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: theme.border }, filterChipActive: { backgroundColor: 'rgba(199,243,107,0.08)', borderColor: 'rgba(199,243,107,0.25)' }, filterChipText: { color: theme.subtle, fontSize: 8, fontWeight: '800', letterSpacing: 1 }, filterChipTextActive: { color: theme.accent }, watchCard: { padding: 15, gap: 7 }, watchTitleWrap: { flex: 1 }, watchName: { color: theme.text, fontSize: 14, fontWeight: '800' }, watchSymbol: { color: theme.accent, fontSize: 9, letterSpacing: 1, marginTop: 2 }, watchMint: { color: theme.subtle, fontSize: 10 }, watchMetaRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }, watchMeta: { color: theme.muted, fontSize: 9 }, watchActions: { flexDirection: 'row', alignItems: 'center', gap: 14, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 11, marginTop: 4 }, watchActionSpacer: { flex: 1 }, secondaryAction: { color: theme.blue, fontSize: 8, fontWeight: '900', letterSpacing: 0.8 }, dangerAction: { color: theme.danger, fontSize: 8, fontWeight: '900', letterSpacing: 0.8 }, watchInfoPanel: { gap: 9 },
  emptyState: { alignItems: 'center', paddingVertical: 42, paddingHorizontal: 25, borderRadius: 15, borderWidth: 1, borderStyle: 'dashed', borderColor: theme.border }, emptyGlyph: { color: theme.accent, fontSize: 31, marginBottom: 10 }, emptyTitle: { color: theme.text, fontSize: 15, fontWeight: '800', textAlign: 'center' }, emptyBody: { color: theme.muted, fontSize: 10, lineHeight: 16, textAlign: 'center', marginTop: 8 },
  activityRow: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: theme.border }, activityIcon: { width: 33, height: 33, borderRadius: 11, backgroundColor: theme.surfaceRaised, alignItems: 'center', justifyContent: 'center' }, activityIconText: { color: theme.accent, fontSize: 17 }, activityMain: { flex: 1 }, activityTitle: { color: theme.text, fontSize: 11, fontWeight: '800' }, activityDetail: { color: theme.muted, fontSize: 9, marginTop: 3 }, activityTime: { color: theme.subtle, fontSize: 8, marginTop: 4 },
  bottomNav: { height: 70, flexDirection: 'row', backgroundColor: '#0A0F15', borderTopWidth: 1, borderTopColor: theme.border, paddingBottom: Platform.OS === 'android' ? 4 : 8, paddingTop: 8 }, navItem: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 }, navIcon: { fontSize: 19, color: theme.subtle }, navIconActive: { color: theme.accent }, navLabel: { color: theme.subtle, fontSize: 8, fontWeight: '700', letterSpacing: 0.3 }, navLabelActive: { color: theme.text }, navActiveDot: { width: 3, height: 3, borderRadius: 2, backgroundColor: theme.accent, marginTop: 1 },
  toast: { position: 'absolute', bottom: 83, alignSelf: 'center', maxWidth: '88%', backgroundColor: '#1B2820', borderWidth: 1, borderColor: 'rgba(199,243,107,0.2)', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 11 }, toastText: { color: theme.text, fontSize: 10, fontWeight: '700' },
  scannerRoot: { flex: 1, backgroundColor: theme.bg, paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight || 24) : 30, paddingHorizontal: 20 }, scannerHeader: { gap: 9, paddingVertical: 20 }, scannerClose: { color: theme.accent, fontWeight: '900', letterSpacing: 1, fontSize: 10 }, scannerTitle: { color: theme.text, fontSize: 24, fontWeight: '800' }, cameraFrame: { flex: 1, marginVertical: 22, borderRadius: 22, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(199,243,107,0.3)', alignItems: 'center', justifyContent: 'center' }, scanGuide: { width: 235, height: 235, borderWidth: 2, borderColor: theme.accent, borderRadius: 20, backgroundColor: 'transparent' }, cameraHint: { color: theme.text, backgroundColor: 'rgba(7,10,15,0.75)', paddingHorizontal: 13, paddingVertical: 9, borderRadius: 8, position: 'absolute', bottom: 22, fontSize: 10 }, cameraPermission: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 14, paddingHorizontal: 20 }, cameraPermissionIcon: { color: theme.accent, fontSize: 44 },
  sampleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 12, marginBottom: 8 },
  sampleLabel: { color: theme.subtle, fontSize: 8, fontWeight: '800', letterSpacing: 0.8 },
  sampleChip: { paddingHorizontal: 9, paddingVertical: 5, borderRadius: 7, backgroundColor: '#0B1118', borderWidth: 1, borderColor: theme.border },
  sampleChipText: { color: theme.accent, fontSize: 9, fontWeight: '800' },
  subMetricRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 10 },
  subMetricText: { fontSize: 10, fontWeight: '800' },
  posText: { color: theme.success },
  negText: { color: theme.warning },
  subMetricMuted: { color: theme.muted, fontSize: 10, fontWeight: '600' },
  poolsPanel: { gap: 10 },
  attributionInline: { color: theme.subtle, fontSize: 8 },
  poolRow: { borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 10, gap: 6 },
  poolRowFirst: { borderTopWidth: 0, paddingTop: 2 },
  poolTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  poolName: { color: theme.text, fontSize: 12, fontWeight: '700', flexShrink: 1 },
  poolBadge: { color: theme.blue, fontSize: 8, fontWeight: '800', letterSpacing: 0.7 },
  poolMetricsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  poolMetricText: { color: theme.muted, fontSize: 10 },
  txnBarTrack: { height: 4, borderRadius: 2, backgroundColor: 'rgba(241,139,139,0.28)', overflow: 'hidden', marginTop: 2 },
  txnBarBuy: { height: '100%', backgroundColor: theme.success },
  fundingToggleRow: { flexDirection: 'row', gap: 8 },
  fundingChip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 8, borderWidth: 1, borderColor: theme.border, backgroundColor: '#0B1118' },
  fundingChipActive: { borderColor: 'rgba(199,243,107,0.35)', backgroundColor: 'rgba(199,243,107,0.09)' },
  fundingChipText: { color: theme.subtle, fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
  fundingChipTextActive: { color: theme.accent },
  reviewSwapBtn: { marginTop: 12, borderRadius: 9, borderWidth: 1, borderColor: 'rgba(199,243,107,0.35)', backgroundColor: 'rgba(199,243,107,0.08)', paddingVertical: 10, alignItems: 'center' },
  reviewSwapBtnText: { color: theme.accent, fontSize: 11, fontWeight: '800', letterSpacing: 0.3 },
  syncActionsRow: { flexDirection: 'row', gap: 9, marginTop: 4 },
  observationCard: { backgroundColor: theme.surface, borderRadius: 12, borderWidth: 1, borderColor: 'rgba(244,196,107,0.25)', padding: 12, gap: 5 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.72)', justifyContent: 'flex-end', padding: 14 },
  modalCard: { backgroundColor: theme.surface, borderRadius: 18, borderWidth: 1, borderColor: theme.border, padding: 18, gap: 12 },
  swapSummaryBox: { backgroundColor: '#0B1118', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: theme.border, gap: 6 },
  swapResultBox: { backgroundColor: '#0B1118', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: theme.border, gap: 8, alignItems: 'flex-start' },
});

declare global { var __exitCheckPendingMint: string | undefined; }
