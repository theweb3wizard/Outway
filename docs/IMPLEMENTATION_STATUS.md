# ExitCheck implementation and verification status

**Prepared:** 10 December 2026  
**Product source:** `ExitCheck — Product and Build Blueprint.md` supplied by the project owner.

## Implemented in this handover

- Native React Native/Expo Android project structure; no WebView/PWA wrapper.
- Dark premium mobile design system, custom icon/adaptive icon, four-tab navigation, animated Check-screen entrance, responsive scroll-based screens, status pills, loading/empty/error states, QR scanning UI, and micro-interaction affordances.
- Exact mint entry and base58/32-byte validation.
- Backend Solana `getAccountInfo` mint facts including program owner, decimals, initialized flag, and mint/freeze authority presence.
- Backend CoinGecko token data and token-info adapters with distinct `available`, `not_listed`, `provider_error`, and `partial_data` outcomes.
- CoinGecko attribution shown on the market evidence panel.
- Backend Jupiter Swap API V2 `/order` quote-only adapter with exact integer amount string; no `taker` is sent and transaction is never created.
- Client buy quote followed by a separately requested reverse quote for the exact first-quote output; difference uses BigInt atomic units.
- MWA connect/disconnect hook integration and a server nonce-based, human-readable message-signature verification flow, including app origin binding and short-lived signed session verification. Signing is not conflated with transaction approval.
- Wallet portfolio read endpoint for native SOL balance and Token/Token-2022 parsed token accounts.
- Position-level exit estimate controls for 25%, 50%, and 100% of each returned holding, using exact integer atomic units and a current Jupiter quote.
- Device-local watch and activity storage, plus watch pause/resume/delete.
- Supabase-oriented schema draft for wallet links, watches, observations, and notification events.
- Automated Node tests for shared amount/address domain logic.

## Verification performed here

| Check | Result | Notes |
|---|---|---|
| Node runtime | Pass | Node v22.16.0, above Expo SDK 58's documented minimum 22.13.x. |
| Java runtime | Pass | OpenJDK 21. |
| Android SDK / ADB / Gradle availability | Not available | No `adb` or `gradle` command detected. Native build/install cannot be run in this workspace. |
| npm registry access | Blocked | `registry.npmjs.org` DNS lookup returned `EAI_AGAIN`; dependencies could not be installed here, so no npm lockfile was generated. Run `npm install` in a network-enabled environment and commit the resulting lockfile. |
| Automated Node tests | Pass | 12 tests, 0 failures, including provider normalization and a real Ed25519 nonce/signature round-trip with replay rejection. `npm test` can be re-run without Expo dependencies. |
| TypeScript/TSX parse | Pass | 5 source files transpiled with the installed TypeScript compiler; semantic typecheck still requires installed project dependencies. |
| Local API smoke test | Pass | `/health` returned 200; malformed mint and quote inputs returned 400 with validation messages. |
| Expo typecheck / Expo Doctor | Not run | Requires installed app dependencies. |
| APK build | Not run | Requires Android SDK/Gradle or EAS build credentials/network. |
| Live CoinGecko/Jupiter/RPC calls | Not run | No project API credentials; outbound provider requests unavailable from this environment. |
| MWA connect/sign/reject/reconnect | Not run | Requires Android custom development build plus compatible MWA wallet. |
| Seeker device validation | Not run | Requires physical Seeker hardware. |

## Intentionally incomplete (not represented as working)

1. Cloud watch create/edit/pause/delete persistence. The schema is supplied; the endpoint responds with a clear not-enabled response rather than pretending to save.
2. Scheduled market polling, quota budgeting, observations, deduplication/cooldowns, push notification registration/delivery, quiet hours, and notification history.
3. Jupiter transaction construction, wallet-reviewed signing, `/execute`, confirmed status, and explorer links. Current app is quote-only.
4. Full SPL/Token-2022 edge-case coverage, token extensions, holder distribution, full pool-detail/OHLCV, and richer authority/metadata signals.
5. Complete onboarding, share-intent intake, source/diagnostics settings screen, and release branding identity proof (Digital Asset Links).

## Immediate handoff checklist

1. Install Node 22.13+, Android Studio/SDK, and JDK compatible with Expo SDK 58 / React Native 0.88.
2. Run `npm install`, `npx expo install --fix`, `npx expo-doctor`, `npm test`, and `npm run typecheck`.
3. Add a CoinGecko key with required endpoint access and a supported RPC provider to the backend `.env`.
4. Start backend and set the app's reachable `EXPO_PUBLIC_API_BASE_URL`.
5. Run `npm run android` to create/install the custom development build; do not use Expo Go for MWA.
6. Test with Mock MWA Wallet/Fake Wallet: connect, sign ownership message, reject, reconnect, and disconnect.
7. Validate the same APK on a Seeker device; replace the placeholder identity domain and configure Digital Asset Links before judging/release.
8. Finish cloud watch persistence/worker/push only after explicit quota and privacy decisions; add swap execution last.
