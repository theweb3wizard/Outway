# Outway

**Know your way out before you go in.**

Most Solana traders check a token's ticker, chart, and hype before buying, then discover too late that their actual position size has thin liquidity or no clean exit route. Outway is a native Android companion built for Solana Seeker that connects exact-mint on-chain facts, CoinGecko pool depth, and amount-specific Jupiter quotes before you enter, while you hold, and when you choose to exit.

Outway does not invent a "safety score," promise that a token is legitimate, or guarantee a future fill. It separates raw evidence by source so you can make your own call.

- **Installable Android APK (`versionCode: 2`):** https://expo.dev/accounts/thewebwizard00/projects/outway-seeker/builds/4332a3ce-2fef-47ab-90fc-92857ae4fb09
- **Live Backend Health Check:** https://outway-production.up.railway.app/health

---

## Why Outway exists

On Solana, anyone can copy a token's name, symbol, or image. A chart can look active while the underlying pool is hours old or too shallow for your trade size. A quoted buy price tells you nothing about what selling that exact token amount back into SOL or USDC would return right now.

Outway solves that in four connected steps:

1. **Verify the exact asset (no wallet required):** Paste or QR-scan a mint address to inspect Solana RPC mint/freeze authority and decimals alongside CoinGecko token and pool records.
2. **Rehearse the round trip for your size:** Request a Jupiter Swap API V2 buy quote for an exact SOL or USDC amount, then run an independent reverse quote for the exact atomic token output returned.
3. **Watch liquidity and price baselines:** Connect via Mobile Wallet Adapter (MWA), sign a one-time ownership message, and sync CoinGecko reserve/price drop alerts with Expo Push Notifications.
4. **Act deliberately:** Inspect 25%, 50%, or 100% exit quotes on any holding, then review and approve swaps directly in your wallet.

---

## How Coingecko API is used

CoinGecko's Onchain API (powered by GeckoTerminal) is the market and liquidity engine behind Outway. All CoinGecko requests run exclusively on the Node.js backend (`backend/src/providers.mjs` and `backend/src/watchEngine.mjs`). No CoinGecko API key is ever bundled into the Android APK.

- **Token market context (`GET /onchain/networks/solana/tokens/{mint}?include=top_pools`):** Fetches indicative USD price, total pool reserve, 24-hour trading volume, 24-hour price change, FDV/market cap, and the top 3 liquidity pools sorted by USD reserve.
- **Pool age and DEX activity:** Extracts `pool_created_at` (displayed as pool age, such as `3h old` or `14d old`), DEX venue (`raydium`, `meteora`, `orca`), and 24-hour buy/sell transaction counts so traders can see where liquidity actually sits.
- **Token metadata (`GET /onchain/networks/solana/tokens/{mint}/info`):** Retrieves CoinGecko ID, websites, social handles, and description, kept strictly separate from on-chain authority facts.
- **Threshold watch alerts:** The backend watch evaluator polls CoinGecko on a cooldown-controlled schedule, compares current pool reserve or price against the user's saved baseline, and dispatches an Expo Push Notification when a threshold is crossed. API errors (`provider_error`) are isolated and never trigger false market alerts.
- **Attribution:** Every market and pool panel in the mobile UI displays **"Data provided by CoinGecko"** directly alongside the values it powers, following the [CoinGecko Attribution Guide](https://brand.coingecko.com/resources/attribution-guide).

---

## How Solana Mobile is used

Outway is scaffolded from the official Solana Mobile `expo-kit-wallet` template (`gh:solana-mobile/templates/mobile/expo-kit-wallet`) using Expo SDK 58, React Native 0.88, `@solana/kit`, and `@wallet-ui/react-native-kit`. It compiles to a native Android APK (no WebView or website wrapper).

- **Polyfills & provider setup:** `index.js` loads `polyfill.js` (`react-native-quick-crypto` and `Buffer`) before `expo-router/entry`. `MobileWalletProvider` and `ClusterProvider` wrap the root layout in `src/features/core/data-access/app-providers.tsx`.
- **Wallet connection & portfolio read:** `useMobileWallet().connect()` authorizes the public account. Holdings (native SOL plus classic SPL Token and Token-2022 accounts) are read separately via Solana RPC.
- **Meaningful message signing (`signMessages`):** To enable server-synced watch alerts, the user signs a human-readable, nonce-bearing message (`Outway — Enable synced watch ownership`) containing the app origin, wallet address, network, expiry, and an explicit note that signing cannot move funds. The backend verifies the Ed25519 signature and rejects replayed nonces.
- **User-approved swap signing (`signTransactions`):** When a user taps **Review buy/exit swap in wallet**, the backend builds a fresh Jupiter Swap API V2 `/order` with `taker` set to the user's address. The client decodes the transaction with `@solana/kit` `getTransactionCodec()`, requests explicit approval via `useMobileWallet().signTransactions()`, and submits the signed payload to `/api/swap/execute`. Outway never requests seed phrases, never custodies keys, and never retries a transaction automatically.

---

## Architecture

```text
Outway Android APK (Expo SDK 58 / React Native / TypeScript / @wallet-ui/react-native-kit)
  ├─ Check Tab      ──► Exact mint / QR scan, CoinGecko pool depth, SOL/USDC buy & reverse quotes
  ├─ Positions Tab  ──► MWA connect, SOL + SPL/Token-2022 holdings, 25/50/100% exit quotes, nonce sign
  ├─ Watch Tab      ──► Local watches + synced CoinGecko reserve/price drop push alerts
  ├─ Activity Tab   ──► Local trail of checks, quote snapshots, and user-approved swaps
  └─ Review Modal   ──► MWA signTransactions() -> Jupiter V2 /execute -> Solscan link
         │
         ▼ (HTTPS / JSON, no secrets in APK)
Outway Node.js API (backend/src/server.mjs)
  ├─ Solana RPC (Helius)        ──► Mint account layout, decimals, authorities, token accounts
  ├─ CoinGecko Onchain API      ──► Token data, top pools, pool age, 24h buys/sells, info
  ├─ Jupiter Swap API V2        ──► Quote-only /order, taker-assembled /order, /execute
  ├─ Ed25519 Nonce & Session    ──► Replay-protected ownership verification & HMAC session tokens
  └─ Watch Engine & Expo Push   ──► Persistent watch store, cooldown dedupe, push dispatch
```

### Engineering & Safety Boundaries
- **Exact integer math:** All token amounts, decimal conversions, percentage slices, and round-trip comparisons use `BigInt` atomic-unit strings in [shared/amounts.mjs](shared/amounts.mjs). Floating-point numbers are used only for display formatting.
- **Distinct provider states:** `available`, `not_listed`, `provider_error`, `partial_data`, `not_found`, `unsupported`, `quote_available`, and `no_quote` are never collapsed into a green checkmark.
- **Zero secrets in client:** `COINGECKO_API_KEY`, `JUPITER_API_KEY`, `SOLANA_RPC_URL`, and `SESSION_SECRET` stay strictly on the backend.

---

## Project Structure

- `index.js`, `polyfill.js`, `src/app/` : Official `expo-router` + `react-native-quick-crypto` entry chain.
- `src/screens/ExitCheckApp.tsx` : Main 4-tab UI, first-launch onboarding, QR scanner, and swap review modal.
- `src/api/client.ts` : Typed backend API client.
- `src/storage/localStore.ts` : Device-local `AsyncStorage` persistence for watches, activity, and onboarding state.
- `shared/amounts.mjs`, `shared/solana-address.mjs` : Shared `BigInt` math and 32-byte base58 address validation.
- `backend/src/server.mjs` : Native Node HTTP API server.
- `backend/src/providers.mjs` : Solana RPC, CoinGecko Onchain, and Jupiter Swap API V2 adapters.
- `backend/src/watchEngine.mjs` : Persistent watch store, threshold evaluator, cooldown deduplication, and Expo Push dispatcher.
- `backend/sql/001_initial_schema.sql` : Optional Supabase/Postgres schema for managed cloud deployments.
- `backend/tests/` : Automated Node test suite (`16` tests).

---

## Local Setup & Running

### Prerequisites
- Node.js `22.13+` (tested on `24.21.0`)
- CoinGecko API key (with on-chain endpoints), Jupiter Swap V2 API key, and a Solana RPC URL (such as Helius)
- Android device or emulator with an MWA-compatible wallet (Phantom, Solflare, Seed Vault, or Mock MWA Wallet)

### 1. Install dependencies
```bash
npm install
```

### 2. Configure and start the backend
```bash
cd backend
cp .env.example .env
# Fill in COINGECKO_API_KEY, JUPITER_API_KEY, SOLANA_RPC_URL, and SESSION_SECRET
cd ..
node --env-file=backend/.env backend/src/server.mjs
```
Health check: `curl http://localhost:8787/health`

### 3. Live backend (already deployed on Railway)
The production backend is live on Railway:
- Health check: `https://outway-production.up.railway.app/health`

To deploy your own instance, a [render.yaml](render.yaml) blueprint is included at the repository root (or connect the repo on Railway with root directory `/` and start command `node backend/src/server.mjs`). Set `COINGECKO_API_KEY`, `JUPITER_API_KEY`, `SOLANA_RPC_URL`, and `SESSION_SECRET` in the host dashboard, then point `EXPO_PUBLIC_API_BASE_URL` in `.env` (and `extra.apiBaseUrl` in `app.json`) to your deployed `https://` URL before building the APK.

### 4. Configure and run the Android app
The repo already points `extra.apiBaseUrl` in `app.json` to the live Railway backend (`https://outway-production.up.railway.app`). For local development against your own backend, copy `.env.example` to `.env` and set `EXPO_PUBLIC_API_BASE_URL` (`http://10.0.2.2:8787` for an Android emulator or your LAN IP for Wi-Fi testing).

Build an Android APK via EAS Cloud (no local Android Studio required):
```bash
npx eas-cli login
npx eas-cli build --platform android --profile preview
```
On Windows with a relocated `Documents` junction, run `npx eas-cli build` from the real target path with `EAS_SKIP_AUTO_FINGERPRINT=1`.

### Testing tip for MWA wallets
Install **Phantom** or **Solflare** on your Android device (or use a Solana Seeker with Seed Vault). Unlock your wallet app before tapping **Connect with MWA** or **Sign ownership message** for the smoothest popup. Because `outway.app` is a placeholder domain without a hosted Digital Asset Links file, Phantom displays an unverified-app warning on the hackathon APK; tapping Connect proceeds normally on Solana mainnet.
Or build locally if JDK 17+ and Android SDK are installed:
```bash
npm run android
```

---

## Verification & Tests

Run the automated test suite and TypeScript semantic check:
```bash
npm test
npm run typecheck
```
- `npm test` runs 16 Node tests covering `BigInt` decimal arithmetic, base58 address validation, CoinGecko token/pool normalization, `provider_error` isolation, Jupiter V2 quote-only and `/order` + `/execute` flows, Ed25519 nonce replay rejection, and watch threshold push deduplication.
- `npm run typecheck` runs `tsc --noEmit` across TypeScript and shared `.mjs` modules.

---

## Security Notes

- Never commit `.env` or `backend/.env` (both are excluded in `.gitignore`).
- Never enter or store seed phrases or private keys in Outway.
- Replace the placeholder `APP_ORIGIN` (`https://outway.app`) with your controlled domain and configure Solana Mobile Digital Asset Links before public release.
