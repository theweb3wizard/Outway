# Outway implementation and verification status

**Updated:** 14 December 2026  
**Project root:** Official Solana Mobile `expo-kit-wallet` template (`gh:solana-mobile/templates/mobile/expo-kit-wallet`)  
**Live API:** `https://outway-production.up.railway.app` (Railway, Node.js HTTP server)

## Implemented

- **Official template foundation:** Scaffolded via `npx solana-mobile@latest create`, using `expo-router/entry`, `polyfill.js` (`react-native-quick-crypto` + `Buffer`), `ClusterProvider` (defaulting to `solana:mainnet`), and `MobileWalletProvider` (`@wallet-ui/react-native-kit`).
- **Branding & onboarding:** Renamed to **Outway** (`app.outway.mobile`, `versionCode: 2`), custom 1024x1024 PNG app/adaptive icons, dark graphite-and-lime design system, skippable first-launch onboarding modal, and header `?` help button.
- **Exact-mint token check & QR scanner:** Base58 32-byte address validation, quick example chips (`JUP`, `BONK`, `USDC`, `SOL`), camera QR scanning (`expo-camera`), copyable mint, and distinct provider states (`available`, `not_listed`, `provider_error`, `partial_data`, `not_found`, `unsupported`).
- **CoinGecko Onchain intelligence:** Token data via `GET /onchain/networks/solana/tokens/{mint}?include=top_pools` and `/info` on the backend. Displays price, total reserve, 24h volume, 24h change, market cap/FDV, and top 3 DEX pools sorted by reserve with pool age and 24h buy/sell ratio bars. Visible `"Data provided by CoinGecko"` attribution sits beside market and pool panels.
- **Jupiter Swap API V2 quote & execution:**
  - Quote-only rehearsal (`SOL` or `USDC` toggle) with independent reverse quote using exact `BigInt` atomic units.
  - Separate user-approved swap flow (`POST /api/swap/order` with `taker` + `@solana/kit` `getTransactionCodec()` + MWA `signTransactions()` + `POST /api/swap/execute`) with distinct `confirmed` / `failed` / `submitted` / `unknown` states and Solscan links.
- **Wallet holdings & Token-2022 coverage:** Backend `GET /api/portfolio` reads native SOL and parsed accounts for both classic SPL Token (`TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`) and Token-2022 (`TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`) via Helius RPC. Includes 25%, 50%, and 100% position exit quote controls.
- **Wallet ownership signing & synced threshold alerts:** MWA `signMessages` verifies a one-time human-readable nonce (`POST /api/watch/nonce` and `/api/watch/verify`) with replay rejection. Authenticated watch CRUD (`GET/POST /api/watches`, `PATCH/DELETE /api/watches/:id`, `POST /api/watches/evaluate`) persists to `backend/data/watches.json`, evaluates CoinGecko reserve/price drop thresholds with 15-minute cooldown deduplication, isolates `provider_error` from market alerts, and dispatches Expo Push Notifications with mint deep-linking.
- **Human-readable errors & modal layout:** `friendlyError()` translates network, timeout, and Android MWA session errors into plain English; `fullWidthPrimaryButton` keeps action buttons visible inside vertical cards and modals.

## Verification performed

| Check | Result | Notes |
|---|---|---|
| Automated Node tests (`npm test`) | Pass | 16/16 passing (`domain.test.mjs`, `providers.test.mjs`, `wallet-auth.test.mjs`, `phase3.test.mjs`). |
| TypeScript check (`npm run typecheck`) | Pass | `tsc --noEmit` exited with 0 errors. |
| Android native prebuild | Pass | `npx expo prebuild --platform android --no-install` succeeded cleanly. |
| Live Railway backend | Pass | `/health` returned `200` with CoinGecko, Jupiter, and Helius configured; `/api/token` (JUP) returned `available` with 3 pools. |
| Live Helius portfolio RPC | Pass | Returned full coverage across SPL Token and Token-2022 after fixing the Token-2022 program ID typo. |
| EAS Android APK build (`preview`) | Pass | Built via EAS Cloud (`@thewebwizard00/outway-seeker`), installed and tested on physical Android phone with Phantom. |
| On-device Check, Pools, Quote, Portfolio | Pass | Verified on physical Android phone: CoinGecko pools/age, Jupiter V2 buy/reverse quote (`1.5 SOL -> 87.11331 USDC`, `-0.02%`), and full-coverage RPC holdings. |

## Remaining post-hackathon items

- Host `.well-known/assetlinks.json` on a controlled domain (`outway.app` replacement) to remove Phantom's unverified-app warning.
- Optionally migrate `backend/data/watches.json` to the supplied Supabase/Postgres schema (`backend/sql/001_initial_schema.sql`).
- Validate on physical Solana Seeker hardware (Seed Vault) when available.
