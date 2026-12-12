import AsyncStorage from '@react-native-async-storage/async-storage';

const WATCH_KEY = '@exitcheck/watches-v1';
const ACTIVITY_KEY = '@exitcheck/activity-v1';
const ONBOARDING_KEY = '@outway/onboarding-v1';

export async function hasSeenOnboarding(): Promise<boolean> {
  try { return (await AsyncStorage.getItem(ONBOARDING_KEY)) === '1'; }
  catch { return false; }
}
export async function markOnboardingSeen() {
  try { await AsyncStorage.setItem(ONBOARDING_KEY, '1'); }
  catch { /* ignore storage errors */ }
}

export type LocalWatch = {
  id: string; mint: string; name: string; symbol: string; addedAt: string; paused: boolean;
  thresholdPercent: number; lastPriceUsd: string | null; lastCheckedAt: string | null;
};
export type ActivityItem = {
  id: string; type: 'quote' | 'check' | 'swap'; title: string; detail: string; createdAt: string; status: string;
};

export async function readWatches(): Promise<LocalWatch[]> {
  try { return JSON.parse((await AsyncStorage.getItem(WATCH_KEY)) || '[]') as LocalWatch[]; }
  catch { return []; }
}
export async function saveWatches(watches: LocalWatch[]) { await AsyncStorage.setItem(WATCH_KEY, JSON.stringify(watches)); }
export async function addWatch(watch: LocalWatch) {
  const current = await readWatches();
  if (current.some((item) => item.mint === watch.mint)) return current;
  const next = [watch, ...current];
  await saveWatches(next);
  return next;
}
export async function readActivity(): Promise<ActivityItem[]> {
  try { return JSON.parse((await AsyncStorage.getItem(ACTIVITY_KEY)) || '[]') as ActivityItem[]; }
  catch { return []; }
}
export async function addActivity(item: ActivityItem) {
  const next = [item, ...(await readActivity())].slice(0, 60);
  await AsyncStorage.setItem(ACTIVITY_KEY, JSON.stringify(next));
  return next;
}
