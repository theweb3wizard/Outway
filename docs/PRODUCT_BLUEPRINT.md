# ExitCheck — Product and Build Blueprint

**Version:** 1.0 · 8 December 2026  
**Target:** Long Tail Solana Hackathon — Seeker Mobile Apps with CoinGecko Data  
**Product decision:** Build ExitCheck as a native Android, wallet-aware token decision and exit-management companion. The product should take a user from checking a token before entry, through observing a position they hold, to making an informed and explicitly approved exit. Do not reduce the product vision to a one-screen quote checker. Build the complete product in ordered, testable slices so its most important end-to-end path works before optional infrastructure consumes the schedule.

## 1. What we are building

**ExitCheck helps active Solana traders understand the identity, current market context, and current exit route for a token—first before they buy, and again while they hold it.** It is a mobile decision-support and trade-execution companion, not a token-certification service, investment adviser, or promise that a future sale will succeed.

The central user question is:

> “Is this the token I meant to trade, what does a buy and possible sell look like for my amount right now, and what has changed since I decided to hold it?”

The product answers that question by connecting three different kinds of evidence:

1. **Token identity and risk signals:** the mint address, verification/provider information, on-chain authority information, and clearly attributed risk indicators.
2. **Market context:** CoinGecko/GeckoTerminal token and pool data such as price, reserve/liquidity observations, volume, pool age where available, and trends.
3. **Trade route estimates:** a current Jupiter quote for a particular mint pair and exact amount. A reverse-direction quote is a second estimate—not a guarantee that the first trade can be unwound or that either quote will still exist at execution time.

The full product has four connected jobs:

- **Check before entry:** confirm the exact mint and inspect evidence before a buy.
- **Rehearse the trade:** see an indicative buy quote and a reverse quote for the amount the buy quote would return.
- **Watch a real position:** track a connected wallet’s selected holdings or manually watched mints, preserve snapshots, and alert when defined market conditions change.
- **Act deliberately:** let the user initiate a buy or sell through a separate wallet-reviewed transaction flow, if the current quote and supported asset permit it.

The differentiator is not a new “safety score.” It is a phone-native workflow that ties the exact mint, the user’s amount or position, current route estimates, and market evidence together, then carries the evidence into a watch-and-review loop.

## 2. Who it is for and why

### Primary user

A mobile-first Solana trader who buys or holds newly launched, lesser-known, or volatile SPL tokens and sometimes encounters lookalike mints, weak liquidity, confusing market data, or uncertainty about what a sale of their actual position would return.

The initial user segment is a **product hypothesis**, not a measured market-size claim. Public reports provide examples of a user buying a same-name impersonator and receiving no available swap quote, and another asking how to handle an unknown token. They establish plausible failure modes, not prevalence. [1] [2]

### User jobs

When I get a token address from a chat, feed, QR code, or wallet, help me determine whether it is the exact asset I meant and show the evidence behind that identification.

When I consider a trade of a particular size, show me current indicative buy and reverse-sell quotes for that amount, along with the market context and uncertainty.

When I already hold a volatile token, help me see the current exit estimate for a meaningful portion of my position and what has changed since the last observation.

When I choose to trade, make the exact transaction and its consequences visible before I approve it in my wallet.

### What ExitCheck is not

ExitCheck does not declare a token safe, legitimate, or guaranteed sellable. It does not predict rugs or future price. It does not recover funds, block all scams, or make an inherently untradable token tradable. It does not calculate taxes, custody keys, ask for seed phrases, or trade automatically. It does not call an unlisted CoinGecko mint a scam. A positive verification mark, available route, or current quote is not a guarantee of value or future execution. Solana’s documentation explicitly distinguishes canonical token identity from endorsement or safety. [3]

## 3. Product principles

**Mint before ticker.** The mint address is the asset identifier. Names, symbols, images, social links, and descriptions can be copied or supplied by untrusted parties.

**Evidence before verdict.** Show the facts, source, observation time, and missing-data state. Do not collapse conflicting evidence into an opaque numerical risk rating.

**Different sources answer different questions.** CoinGecko/GeckoTerminal provide market and pool context. Jupiter provides a route quote for a specific trade request. Solana RPC provides chain/account facts. Do not blend these into one implied guarantee.

**A quote is not an execution.** A quote may expire, change, fail, or be unavailable at the time the wallet signs or the transaction lands. Clearly separate estimate, transaction preview, wallet approval, submission, and confirmed result. Jupiter’s documentation warns that prices move and transactions can fail. [4] [5]

**Human approval for every asset movement.** No unattended trading, hidden approvals, or transactions without an explicit user action and wallet review.

**Full product vision, phased implementation.** “Build everything” means specify the complete useful product and finish its workflows reliably—not start every subsystem simultaneously. Each slice must be real, tested, and connected to the previous slice.

## 4. The complete user experience

### 4.1 First launch and onboarding

Explain ExitCheck in plain language: “Check token identity, current route estimates, and market conditions. Quotes are estimates, not guarantees.” The user can continue in manual-check mode without a wallet.

Ask for notification permission only when the user turns on a watch. Do not ask for camera permission until they tap Scan. Do not require wallet access merely to look up a mint.

Offer two ways to begin: **Check a token** or **Connect wallet**. The app must make clear that connecting reveals a public address and lets the app read public holdings; it does not give ExitCheck custody or permission to move funds.

### 4.2 Add a token

Accept a pasted mint address, a QR scan, or a token shared into the app from another Android app. Validate Solana address syntax. Resolve the mint on Solana and obtain token metadata. If metadata or indexed market data is missing, show “Not available from this source” rather than substituting a similarly named token.

Show the full mint in a copyable, expandable field. If the user arrived by ticker/name rather than mint, display possible same-symbol assets as **different mints**, not as interchangeable results. Never silently choose the token with the most volume.

### 4.3 Token evidence page

Show a compact top area with token name/symbol (label metadata source and verification state), full mint, network, copy/share actions, and last refreshed time.

Below it, separate evidence into panels:

- **Identity:** mint, decimals, token program, provider verification/listing signals, and relevant authority/extension indicators where available.
- **Market activity:** indicative USD price, reserve/pool context, trading volume, recent activity, pool/DEX identity, pool age if returned, and trend history when fetched.
- **Current route:** current quote for the requested direction and amount, source, estimated output, quote time, route/venue details returned by the API, and price impact/fees when available.
- **What is unknown:** sources without a result, unsupported token/program features, stale data, and disagreements between providers.

Do not display a green “safe” badge. Use specific phrases such as “Jupiter returned a quote for this request at 12:04 UTC” or “CoinGecko has no indexed token record for this mint.”

### 4.4 Amount-specific pre-trade rehearsal

The user chooses input amount and quote currency, such as SOL or USDC, then chooses whether they are exploring a buy or checking a holding they already own.

For a hypothetical buy, request a current quote from the funding asset into the target mint. Use the exact output amount from that quote as the input amount for a reverse quote back to the selected funding asset. Present the two estimates as two independent requests made at their respective times. If a quote fails or expires, label the state accurately.

The result should show: input amount; estimated token output; reverse estimated output; estimated round-trip difference in units and percentage where calculations are valid; quote times; route/source; returned fee or price-impact fields; and CoinGecko/GeckoTerminal market context. The calculated difference is an estimate of two current quote requests, not a realized loss, future sell guarantee, or complete cost model unless every fee is actually represented.

For a token already held, let the user select 25%, 50%, 100%, or a custom amount of the current position, then request a reverse quote into SOL or USDC. The exact amount must use token decimals and integer atomic-unit arithmetic. If there is no route, state “No quote returned for this amount at this time.” Do not infer whether the cause is a honeypot, liquidity, routing support, token restriction, or API failure unless evidence supports that explanation.

### 4.5 Connect a wallet and portfolio

Use Mobile Wallet Adapter (MWA) through the supported React Native wallet packages. For a read-only view, wallet authorization returns the public account; balances and token accounts are read separately from Solana RPC. Authorization is not a signature and does not prove ownership to a backend. [6] [7]

The portfolio view should show supported token accounts, balance, mint, approximate USD value where CoinGecko has coverage, and last read time. State that this can be incomplete due to token-program support, RPC/indexer limits, missing price sources, or unparsed accounts. Do not imply wallet history or holdings are comprehensive unless the implementation proves it.

### 4.6 Watchlist, position monitoring, and alerts

Users can watch a manually entered mint or select a connected-wallet holding. For a wallet holding, ask whether they want to store the public wallet address on ExitCheck’s service so the app can refresh while closed. Explain the purpose, retention, deletion, and whether the address is associated with an account. Do not quietly upload every address or asset.

Let each watch define:

- Token mint and network.
- Position quantity (optional; can be read on refresh if the user opted in).
- Quote output asset (SOL or USDC initially).
- Watch conditions (examples: market reserve observation falls by a user-chosen percentage; 24-hour volume drops below a user-set amount; refreshed position-size quote changes by a user-set percentage; no quote is returned after a user-initiated refresh).
- Polling cadence selected from safe server-configured options; do not promise a cadence until quota and worker reliability are tested.
- Quiet hours and push-notification preferences.

Use CoinGecko/GeckoTerminal snapshots and user-defined thresholds to decide when to run a fresh quote or send a market-condition alert. CoinGecko docs provide token/pool snapshots and OHLCV, but they do not describe a per-user watch subscription or a freshness SLA. ExitCheck must implement and operate polling, quotas, comparison state, and notification delivery itself. [8] [9] [10]

An alert should state the observation and its timestamp, for example: “The tracked pool reserve observation is 18% lower than your saved check; refreshed route quote: …” Avoid “rug detected,” “sell now,” or claims that a change is persistent unless confirmed across observations. Add deduplication, cooldowns, failure handling, and an alert history so an API outage does not look like a market event.

### 4.7 User-initiated trade execution

Execution is a separate flow, not an automatic continuation from an alert. The user taps **Review swap**, sees source and destination mints, exact input, expected output, price impact/fees and any available token warning, then chooses **Open in wallet to approve**. Use current Jupiter Swap API V2 when available. `/order` without `taker` is suitable for quote-only; an actual managed trade requires a taker and a separate signing/execution process. [4] [5]

The wallet presents the transaction for review and signing. The app must not promise execution. After approval, report submitted, confirmed, failed, expired, or unknown distinctly, using the returned signature and Solana RPC status. Do not automatically retry a trade whose final status is unknown. Provide an explorer link. Keep this feature behind a stable quote-only and wallet-flow implementation; it is a full-product capability, not permission to compromise correctness or user control.

## 5. Navigation and screen requirements

Use four primary tabs:

**Check:** mint/address entry, camera scan, share intake, recent checks, and no-wallet manual flow.

**My positions:** connect wallet, supported holdings, search/filter, position detail, and manual refresh. Explain missing/unsupported assets.

**Watch:** watched mints/positions, condition summaries, last update, stale/error state, and alert history.

**Activity:** past checks, quote snapshots, user-approved transactions and confirmed statuses. Do not describe quote snapshots as fills.

Global settings include network selector (mainnet/devnet as supported), quote currency, wallet disconnect, notifications, privacy/data retention, API/source attribution, app diagnostics, and disclaimer/help.

Every screen needs loading, empty, stale, offline, rate-limited, unauthorized, malformed-input, unsupported-token, provider-error, and partial-data states appropriate to that screen. Use accessible text labels; do not rely only on green/red color.

## 6. Product data model

Use the following logical entities. Store raw source payloads only when needed for debugging and with short retention; do not persist unnecessary wallet history.

**Token:** `network`, `mint`, `token_program`, `name`, `symbol`, `decimals`, `metadata_source`, `verification_signals[]`, `authority_signals[]`, `metadata_fetched_at`, `provider_coverage`.

**MarketSnapshot:** `network`, `mint`, `source`, `token_price_usd`, `total_reserve_usd`, `volume_24h_usd`, `top_pools[]`, `pool_created_at`, `pool_reserves`, `ohlcv_reference`, `source_last_updated_at`, `fetched_at`, `data_status`.

**QuoteSnapshot:** `input_mint`, `output_mint`, `input_amount_atomic`, `output_amount_atomic`, `input_decimals`, `output_decimals`, `provider`, `route_summary`, `price_impact`, `fees`, `quote_time`, `expiry_or_validity_if_returned`, `request_id`, `status`, `error_code`.

**WalletLink (optional):** `wallet_public_key`, `network`, `wallet_provider`, `authorized_at`, `link_signature_verified_at` (only if message proof is used), `server_sync_consent`, `revoked_at`. Never store secret keys or recovery phrases.

**Watch:** `watch_id`, optional `wallet_public_key`, `mint`, `position_amount_atomic` (optional), `quote_output_mint`, `threshold_rules[]`, `poll_policy`, `notification_preferences`, `created_at`, `last_success_at`, `last_status`, `deleted_at`.

**WatchObservation:** `watch_id`, `market_snapshot_id`, optional `quote_snapshot_id`, `observed_at`, `triggered_rules[]`, `provider_status`.

**NotificationEvent:** `watch_id`, `rule_id`, `observation_id`, `message`, `created_at`, `delivery_status`, `dedupe_key`.

**TradeAttempt (optional execution feature):** `quote_snapshot_id`, `user_confirmed_at`, `wallet_signed_at`, `transaction_signature`, `submission_status`, `confirmation_status`, `error`, `explorer_url`.

Represent token quantities and API amounts as integer strings or BigInt in atomic units. Do not use JavaScript floating-point arithmetic for token amount conversion, quote comparison, or round-trip calculations. Convert to formatted decimals only for display.

## 7. Data providers and exact responsibilities

### Solana RPC

Use RPC for account/token balances, mint/account facts supported by the method, transaction signatures, transaction status and confirmation, and post-trade result tracking. Account and transaction reads are distinct from MWA authorization and signing. Use a configured RPC provider for repeatable app behavior. Public shared endpoints may be rate-limited; handle null, incomplete metadata, versioned transactions, and provider errors explicitly. [11] [12]

### CoinGecko / GeckoTerminal

Relevant official on-chain endpoints include:

- Token data by address: `GET /onchain/networks/{network}/tokens/{address}`. For Solana, network identifier is `solana`; token data can include price, reserve, volume, supply and related top pools. The response is indexed market context, not a quote for the user's amount. [8]
- Token info by address: `GET /onchain/networks/{network}/tokens/{address}/info`. Metadata may be unvetted unless GT-verified or CoinGecko-reviewed. Provider listing status is not an endorsement of safety. [9]
- Pools for token: `GET /onchain/networks/{network}/tokens/{token_address}/pools`. Use this to select and display tracked pools; do not assume the largest displayed pool is the route Jupiter will use. [10]
- Pool detail and composition: `GET /onchain/networks/{network}/pools/{address}`. Composition/balances provide pool context, not guaranteed executable depth for a specific transaction. [13]
- Pool OHLCV: `GET /onchain/networks/{network}/pools/{pool_address}/ohlcv/{timeframe}`. Use for historical market context and charting, not as a live execution price. [14]
- Top holders: `GET /onchain/networks/{network}/tokens/{address}/top_holders`, only if the active account plan supports it. For Solana the API caps the requested list at 40 and documentation marks it Beta. Do not present it as a complete holder list. [15]

Keep CoinGecko keys on a backend. Attribute market data close to where it is shown, following the official attribution guide, and explain exactly how it powers the product in the README section `How Coingecko API is used`. [16] The dedicated Seeker track listing explicitly prohibits putting a key in the APK/repository and requires a proxy/backend. [17]

### Jupiter

Use current Jupiter Swap API V2 for new implementation. `/swap/v2/order` is quote/route information; omitting `taker` returns quote-only without an assembled transaction. V2 amount units are atomic token units. Production rate behavior and key requirements should be verified at implementation. Treat a reverse quote as an independent route estimate. For actual transaction execution, use the documented execution flow and transaction status handling; never claim a swap from a quote. Legacy V1/Metis is no longer actively maintained for new work. [4] [5] [18] [19]

Jupiter token verification/audit fields, where used, are provider signals. “Verified,” “unverified,” “banned,” and audit flags must not be converted into “safe” or “unsafe” without careful source wording. [20]

## 8. Seeker and wallet integration design

Use Expo/React Native as the application framework with the official Solana Mobile template and a custom Android development build. Expo Go cannot load the required MWA Kotlin native modules. The recommended new-app wallet packages are `@wallet-ui/react-native-kit` with `@solana/kit`; the web3.js package is relevant if the project already depends on web3.js v1. [6] [7]

**Important signing requirement:** the dedicated Seeker listing says the app must demonstrate a functioning connect-and-sign flow, and judges install the APK to try it. A read-only public address connection is useful product functionality, but is not enough to satisfy this specific stated requirement. [17]

The preferred meaningful signing flow is the user-initiated **Enable synced Exit Watch** action. Explain that signing a human-readable, nonce-bearing message links the wallet to a server-synced watchlist so the user can manage it from the app and receive alerts while it is closed. Verify the signature server-side. Do not claim that a signature is necessary to read public chain data; it is needed only for the account-bound service. Provide a local-only watch option if the user declines. Do not sign a blank or opaque message. If implementing a user-approved swap, its transaction signature is a separate action with a separate review.

Test the connect, message-sign, rejection, error, disconnect, and reconnect states with the official Mock MWA Wallet/Fake Wallet and on an Android emulator. Seeker hardware is not required for development, but a real Seeker device is useful final validation. Do not claim Seeker Connect support until its exact integration path and compatibility are verified from current Solana Mobile documentation. [6] [7] [21]

## 9. System architecture

### Mobile app

React Native + TypeScript + Expo prebuild/custom development build. Scaffold from official Solana Mobile template; package an installable APK for judges. Use a clean separation between screens/domain state, wallet adapter, API clients, data parsing/formatting, local state and notification registration.

Suggested mobile components/modules:

- `WalletService`: MWA authorize, public address, sign message, sign transaction, disconnect state.
- `SolanaDataService`: token account balances, mint metadata/owner/program facts, transaction status.
- `CoinGeckoClient`: backend requests only; source attribution and response parsing.
- `JupiterClient`: quote-only and (later) order/execute requests, amount conversion, error mapping.
- `WatchService`: local cache, synced watch configuration, refresh, alert history.
- `NotificationService`: opt-in permission, token registration, deep links into watch detail.
- `QuoteMath`: decimal-safe conversion, size percentages, round-trip estimate and display formatting.

### Backend

A small TypeScript API service deployed to a platform that supports environment secrets and scheduled jobs. It protects CoinGecko credentials, serves normalized app responses, stores only consented watch configurations and observation state, polls according to an explicitly quota-budgeted schedule, and dispatches push alerts. Consider a managed Postgres database for users/watches/observations and a queue/cron worker for scheduled polling. Pick a scheduler/push provider only after confirming it supports the expected frequency and budget. Do not depend on the mobile app being open to deliver background alerts.

The server should validate all inputs, enforce rate limits and quotas per installation/account, redact credentials from logs, use HTTPS, authorize watch ownership through verified wallet signatures, and support delete/revoke actions. A wallet address is public on-chain, but tying it to app usage, alert settings, device token, or personal account is sensitive behavioral metadata.

### Request flow

1. Mobile requests token details from ExitCheck backend by network + mint.
2. Backend fetches CoinGecko/GeckoTerminal data with server-side key, normalizes it, records source timestamps/status, and returns only the needed fields.
3. Mobile requests a Jupiter quote for exact input/output mint and raw amount. Backend proxy is preferred if an API key is required; keyless low-rate quote path may be suitable during a small demo, but don't bake assumptions into the client.
4. User optionally authorizes MWA; app reads public token account data from RPC.
5. User opts into cloud monitoring and signs a nonce-bearing message. Backend verifies signature and binds the watch to that public key.
6. Scheduled worker fetches market context and refreshes route quote only when threshold rules justify the additional call. It deduplicates observations/alerts and stores provenance.
7. User opens an alert, reviews fresh data, and may initiate a new quote or swap. Old alerts never serve as current trade quotes.

### Observability

Track provider latency, 429s, response schema changes, null/missing data rates, scheduler delay, notification delivery failures, quote no-route frequency, wallet connection/signing failures, and crash-free installs. Do not log private credentials or full wallet address if not required. Keep enough structured error detail to distinguish provider outage from a negative signal.

## 10. Core status vocabulary

Use shared domain statuses throughout app, API and tests:

- `available`: provider returned the requested field/data.
- `not_listed`: provider has no indexed record; not a scam verdict.
- `unverified`: source has no verification mark; not proof of maliciousness.
- `warning_signal`: specific source returned a caution/authority/risk signal; show the field and source.
- `quote_available`: a current quote was returned for these inputs and amount.
- `no_quote`: provider returned no route/quote for the request; does not diagnose why by itself.
- `quote_expired_or_stale`: quote is beyond its freshness/validity; refresh before action.
- `provider_error`: timeout, HTTP error, rate limit, or invalid response.
- `partial_data`: some sources returned data and others did not.
- `unsupported`: the specific feature or token program is not supported.
- `transaction_pending`, `transaction_confirmed`, `transaction_failed`, `transaction_unknown`: separate states based on chain evidence.

Never render `provider_error`, `not_listed`, or `partial_data` as a successful green check.

## 11. Security, privacy, and user control

- Never request, receive, log, or store seed phrases or private keys.
- Never place CoinGecko or Jupiter credentials in the Android package, source repository, public logs, demo recordings, or app configuration bundled with the client.
- Use a human-readable wallet-sign message with unique nonce, network, app name, and exact purpose. Reject replayed nonces and verify signer matches the claimed account.
- Separate wallet connection authorization, message signature for cloud watch ownership, and transaction signature for an actual swap.
- Require explicit opt-in before uploading a wallet address or storing a watchlist server-side. Provide revoke/delete controls and local-only use when possible.
- Make market-data and route sources, timestamps, missing values, and calculation logic inspectable.
- Treat user-provided token names, URLs, social links, metadata and QR payloads as untrusted input. Never open embedded token links automatically.
- Avoid automatic transaction retries when confirmation is unknown. Always show a transaction explorer link and ask the user to check status before trying again.
- Provide a visible product limitation statement near quote and risk details, not only in legal settings.

## 12. Product success measures

Hackathon judging is not the same as product-market validation. Track both.

**Task success:** a test user can scan/paste a mint, identify the exact mint, request an amount-specific quote, understand the outcome, and locate the source/unknown data without coaching.

**Decision usefulness:** users can explain what changed their decision, if anything. Record whether they found the mint mismatch, no quote, high estimated round-trip gap, or changing market context relevant. Do not count compliments as evidence.

**Repeat value:** users can name a concrete reason to refresh or keep a watch. If not, watch/push features are not yet validated as retention drivers.

**Reliability:** the app distinguishes market warning from API failure, handles wallet rejection, returns stable results on clean install, and does not misstate quote or transaction status.

**Integration proof:** CoinGecko data visibly informs a user decision; MWA connect and a meaningful signing flow work on the APK judges install; attribution is visible and correct.

For a small qualitative test, interview 5–8 active Solana traders. Ask about their last unfamiliar-token decision, what they checked, whether they experienced a no-route or impersonator event, whether existing wallet warnings were enough, and whether their actual position size matters to their exit decision. Have them use a real or public mint without first pitching the app. Ask whether they would return and why. This is directional validation, not statistical proof.

## 13. Definition of done for a genuinely complete product

The complete ExitCheck product is not done merely because a dashboard renders. The following outcomes must work:

1. A user can inspect a token by mint without connecting a wallet.
2. An identity mismatch or unverified state is explained without a false safety verdict.
3. A user can request a buy quote and a reverse quote for the exact resulting amount; all arithmetic is decimal-safe and estimates are labelled.
4. A connected wallet can display supported holdings with incomplete-coverage caveats.
5. A user can select an actual holding amount and request a current route estimate.
6. A user can create, pause, edit, and delete a watch; choose a threshold; and understand how server monitoring works.
7. The service detects a threshold event, records the source/time, deduplicates it, and delivers an opt-in notification or a visible delivery failure.
8. An alert always leads to a fresh quote before any action; historical values are not reused as current execution prices.
9. If swap execution is enabled, the user reviews a fresh transaction, approves it in MWA, sees submission/confirmation status, and can inspect the chain signature. No silent or automatic trades occur.
10. User can revoke wallet access, disable notifications, and delete synced watch data.
11. CoinGecko data and other provider information are attributed near display; source and timestamp are visible.
12. Missing coverage, rate limits, stale data, API failure, unsupported token programs, no route, user rejection, and unknown transaction status all have honest, distinct UX.

## 14. Build sequence: full vision, responsible delivery

This is not a proposal to shrink the product. It is the dependency order for building the complete product without leaving its central promise broken. The hackathon is listed as running 1–15 December 2026; the exact Seeker submission cutoff time must be checked on the live submission form. [17] [22]

### Stage A — Proof and foundations (start now)

- Claim the complimentary CoinGecko Analyst access before the listing’s stated 12 December 23:59 UTC access-request deadline if the product needs those endpoints. Confirm actual account plan, quota, and endpoint availability.
- Scaffold the official native Solana Mobile Expo template and create a clean Android development build.
- Prove MWA connect, message signing, rejection state, APK install, and Fake Wallet path before major UI work.
- Prove one live CoinGecko mint → token info/pool data request through backend and one Jupiter V2 amount-specific quote.
- Pick a small set of mints supported by both data sources for tests and demo; do not fabricate coverage.

### Stage B — Complete the core user journey

- Build manual mint entry and scan.
- Build token identity/evidence display with source, timestamp, unknown and conflicting states.
- Build exact-size buy quote and reverse quote flow.
- Build wallet holdings and position-size exit quote.
- Add a real signed-wallet watch enrollment flow for cloud monitoring, with local-only alternative.
- Add a simple watch list, manual refresh, saved snapshots, and compare view.

### Stage C — Complete the useful monitoring loop

- Add backend persistence, scheduler, quota policy and market-signal rules.
- Add user thresholds, polling policies, alert deduplication and history.
- Add push registration, delivery, deep links, quiet hours, pause/delete controls and delivery diagnostics.
- On threshold events, retrieve a fresh position-size quote where within API limits; distinguish an unavailable quote from provider outage.

### Stage D — Complete the deliberate trading loop

- Add explicit user review and MWA transaction signing via current Jupiter V2 execution path.
- Handle quote refresh, transaction expiry, wallet rejection, network errors, submission, confirmation, failure and unknown status.
- Do not auto-retry. Add a test fixture plan and test with a safe, funded dev/test wallet or a carefully controlled mainnet asset only when necessary.

### Stage E — Harden and submit

- Test fresh install on Android emulator with Fake Wallet; test certified Seeker if available.
- Verify all CoinGecko attribution and required README headings: `How Coingecko API is used` and `How Solana Mobile is used`.
- Keep API secrets server-side; scan APK, app bundle and Git history for leaks.
- Publish public GitHub repository; link an installable APK; include `.env.example`, setup steps, two to four screenshots/GIFs, and public video of up to three minutes.
- Demo the app judges can actually install, connect, and sign with. The track listing explicitly rejects wrapped web apps, non-working integrations, leaked keys, mock-only concepts, and template-only reskins. [17]

Within the hackathon, the launch package should prioritize finishing Stages A, B, and a real portion of C, with the best available implementation of D only if it does not compromise a working build. That is sequencing the entire product—not redefining it as a small idea.

## 15. AI-assisted build operating method

Do not ask an AI coding tool to “build the whole app” in one prompt. Give it the PRD, existing repository state, technical constraints, and one milestone at a time. After every milestone, install the app and run the acceptance tests before proceeding. Keep one source of truth for API response types, UI status states, token amount arithmetic, and product language.

### Master project prompt

```text
You are the senior mobile engineer implementing ExitCheck, a native Android Solana product. Read and follow the attached ExitCheck Product and Build Blueprint as the product source of truth.

Product: Help a Solana trader identify a token by exact mint, inspect attributed CoinGecko/GeckoTerminal market context and source-specific risk/verification indicators, check current amount-specific Jupiter V2 route estimates, watch selected wallet positions with explicit consent, receive threshold alerts, and optionally initiate a separate user-approved swap. Never claim a token is safe, a quote guarantees an exit, or an alert predicts a rug. Never fabricate live data.

Environment and stack:
- Existing developer has Expo/React Native APK experience.
- Native Android only; no WebView/PWA wrapper.
- Start from the official Solana Mobile template where feasible.
- Expo custom development build, not Expo Go, for MWA native modules.
- Prefer @wallet-ui/react-native-kit and @solana/kit for a new project unless repository dependencies require otherwise.
- Keep all CoinGecko/Jupiter credentials on the server. Never expose secrets in client code, app config, APK, logs, tests, or git history.
- CoinGecko/GeckoTerminal data is market/pool context. Jupiter supplies amount-specific route estimates. Solana RPC supplies chain/account facts. Preserve the boundary between sources.
- Use exact mint addresses. Use BigInt/integer atomic token amounts and decimals; never float math for token quantities.
- MWA authorization, message signing, and transaction signing are distinct actions. Explain every signature. Never ask for seed phrase/private key.
- Implement clear states for data unavailable, not indexed, stale, rate-limited, no quote, provider error, partial coverage, wallet rejection, pending, failed, and unknown.

Engineering process:
1. Inspect repository and report its stack, current build status, and relevant files before modifying.
2. Work only on the named milestone. Do not add unrequested features or silently change product decisions.
3. Use typed API contracts, domain-level status enums, robust validation, accessible native UI, and reusable components.
4. Add tests for normal cases, missing/null fields, API failures, rate limits, wallet rejection, decimals, and stale data.
5. Never use fabricated data in live product paths. Test fixtures must be clearly isolated and visibly labelled when shown.
6. Run lint, type check, unit tests, Android build, and installation smoke tests after changes. Report exact commands/results and unresolved blockers.
7. Do not claim an integration works until it has been tested in a built APK.

Before implementing an undocumented API, verify its current official docs or ask me to provide the approved endpoint/schema. Do not infer endpoint paths or fields from memory. Preserve the full product vision, but implement in the milestone order I specify.
```

### Milestone prompt pattern

```text
Implement Milestone [N]: [specific outcome from the blueprint].

Acceptance criteria:
- [Observable behavior 1]
- [Observable behavior 2]
- [Failure/empty state]
- [Unit/integration tests]
- [Android build/install check]

Constraints:
- Do not implement future milestones.
- Do not use mock data as live data.
- Keep API credentials server-side.
- Preserve existing working flows.

First inspect the repository, list files you intend to change, and state the implementation plan. Then implement, test, and report changed files, commands, results, and known issues.
```

### Suggested milestone prompts

**Milestone 0 — Baseline and build:** Inspect existing Expo project. Confirm React Native/Expo/Android versions and current APK workflow. Scaffold/merge official Solana Mobile template without destroying useful work. Create a custom development build. Acceptance: APK installs on emulator and opens; no wallet required yet.

**Milestone 1 — MWA proof:** Add wallet provider and connection screen. Connect with Mock MWA Wallet/Fake Wallet. Add a human-readable, nonce-bearing message signing action for enabling cloud watch sync; show exact message purpose and handle rejection. Acceptance: connect, sign, reject, reconnect tested on APK.

**Milestone 2 — Backend and CoinGecko:** Implement typed backend token info/data/pool routes. Store key only in server environment. Implement schema validation, attribution fields, source times, cache, timeouts, 429/error mapping. Acceptance: live supported mint tested; unlisted mint and outage appear as unknown/error, not scam.

**Milestone 3 — Token Check UI:** Build mint paste and QR scanner, exact mint confirmation, token details and pool/market panels. Acceptance: no silent symbol matching; copy mint; attribution visible; loading, partial, missing and error states tested.

**Milestone 4 — Jupiter Quote Engine:** Implement current Swap API V2 quote-only request. Convert human units to raw atomic strings via decimals. Add reverse quote for the returned amount. Acceptance: tests cover integer arithmetic, quote unavailable, rate-limit, stale response, reverse quote failure. Label all quote data as estimates.

**Milestone 5 — Wallet holdings and position quote:** Read token accounts through configured Solana RPC after MWA authorization. Support displayed token programs or clearly mark unsupported. Let user select percentage/custom amount and request a reverse quote. Acceptance: token amounts correct for different decimals and unsupported/missing accounts do not silently disappear.

**Milestone 6 — Watchlist and snapshots:** Add add/edit/pause/delete watch, local snapshots and compare-by-same-amount. Clearly show timestamps and source changes. Acceptance: a refresh cannot compare different token amounts or output assets without labeling the mismatch.

**Milestone 7 — Server monitoring and alerts:** Add consented server-synced watches, signature verification, scheduler, quotas/backoff, market thresholds, dedupe/cooldown, push registration and alert history. Acceptance: alert reproducible from a defined observation; API failure never creates a false market alert; users can pause/delete.

**Milestone 8 — User-approved execution:** Add separate quote review, transaction build/sign/submit/confirmation using current Jupiter V2 docs. Acceptance: user sees exact mints/amounts; wallet rejection and expired/unknown status work; no automatic retry; verified chain signature shown after confirmation.

**Milestone 9 — Release and judging package:** Clean install, Android smoke test, APK audit, repo secret scan, README, screenshots, public demo. Acceptance: judges can install and complete required wallet connect-and-sign flow; CoinGecko clearly powers a user-visible decision; demo is public and within stated length.

## 16. Three-minute demo narrative

1. **Problem (0:00–0:20):** “The ticker is not the token. A current quote is not a promise. ExitCheck ties the exact mint and the size you care about to the evidence available now.”
2. **Input (0:20–0:45):** Share or scan a mint. Show exact address and distinguish it from a similarly named token.
3. **Evidence (0:45–1:15):** Show CoinGecko/GeckoTerminal pool context with visible attribution and timestamps; show verification/risk indicators as source-specific evidence, not a verdict.
4. **Amount (1:15–1:45):** Enter an amount; show buy quote and independent reverse quote or current position-size quote. Explicitly state no transaction was executed.
5. **Seeker (1:45–2:10):** Connect MWA and perform the real, purposeful signing action. Explain the signed purpose in the wallet flow. Use Fake Wallet on emulator if needed.
6. **Watch value (2:10–2:40):** Add the actual mint/position to watch, show a source-timestamped prior snapshot and a fresh comparison or a genuine alert generated by a real observation. If using a controlled threshold for demonstration, label it.
7. **Close (2:40–3:00):** Show the next deliberate action and product limits: source, amount, quote time, uncertainty, no safety or exit guarantee. Show APK/repository availability.

Do not present an artificial market drop, fake wallet balance, synthetic quote, or test push alert as a live real-world event. If a clearly labeled test fixture is necessary, disclose it while demonstrating.

## 17. Decisions locked for implementation

- **Product name:** ExitCheck (working name; confirm trademark/app-store availability before public launch).
- **Track:** Seeker Mobile Apps with CoinGecko Data.
- **Platform:** Native Android, Expo/React Native custom build.
- **Primary user:** Active Solana trader deciding about unfamiliar/volatile tokens and current exits for a real position.
- **Core product:** exact-mint token check + amount-specific buy/reverse quote + wallet-aware position exit estimates + user-configured watch/alerts + separate user-approved swap flow.
- **CoinGecko role:** context and data signals that materially inform identity/market/pool interpretation, not an ornamental price line and not an executable quote.
- **Jupiter role:** current route estimates and optional user-approved swap execution.
- **Wallet role:** identify/read public holdings, sign a clearly explained opt-in cloud-watch message, and separately approve a user-initiated transaction if enabled.
- **Trust model:** source-specific evidence, explicit unknown states, visible timestamps and no composite “safe” rating.
- **Do not claim:** safe token, guaranteed exit, guaranteed quote fill, future liquidity, comprehensive risk detection, market uniqueness, or validated broad demand.

## References

[1]: https://www.reddit.com/r/solana/comments/1gqgnzp/i_mistakenly_bought_a_scam_token_and_now_i_cant/ "Solana user report of an impersonator token and no available quote"
[2]: https://www.reddit.com/r/solana/comments/1ap2c4b/how_can_i_figure_out_if_a_token_is_safe_to_swap/ "Solana user question about an unknown token"
[3]: https://solana.com/developers/docs/tokens/how-to-verify-a-token "Solana token verification and what it means"
[4]: https://developers.jup.ag/docs/swap "Jupiter Swap API overview"
[5]: https://developers.jup.ag/docs/swap/order-and-execute "Jupiter order and execute flow"
[6]: https://docs.solanamobile.com/get-started/react-native/installation "Solana Mobile React Native installation"
[7]: https://docs.solanamobile.com/get-started/react-native/invoke-mwa-sessions-directly "Solana Mobile React Native MWA sessions"
[8]: https://docs.coingecko.com/reference/token-data-contract-address "CoinGecko on-chain token data by contract address"
[9]: https://docs.coingecko.com/reference/token-info-contract-address "CoinGecko on-chain token info by contract address"
[10]: https://docs.coingecko.com/reference/top-pools-contract-address "CoinGecko top pools by token address"
[11]: https://solana.com/docs/rpc/http/getsignaturesforaddress "Solana getSignaturesForAddress RPC"
[12]: https://solana.com/docs/rpc/http/gettokenaccountsbyowner "Solana getTokenAccountsByOwner RPC"
[13]: https://docs.coingecko.com/reference/pool-address "CoinGecko on-chain pool details"
[14]: https://docs.coingecko.com/reference/pool-ohlcv-contract-address "CoinGecko pool OHLCV"
[15]: https://docs.coingecko.com/reference/top-token-holders-token-address "CoinGecko top token holders"
[16]: https://brand.coingecko.com/resources/attribution-guide "CoinGecko attribution guide"
[17]: https://superteam.fun/earn/listing/long-tail-seeker-mobile-apps-with-coingecko-data/ "Official Long Tail Seeker Mobile Apps with CoinGecko Data listing"
[18]: https://developers.jup.ag/docs/api-reference/swap/order "Jupiter Swap API V2 order reference"
[19]: https://developers.jup.ag/docs/portal/rate-limits "Jupiter Developer Platform rate limits"
[20]: https://developers.jup.ag/docs/tokens/token-information "Jupiter token information"
[21]: https://github.com/solana-mobile/mock-mwa-wallet "Official Solana Mobile Mock MWA Wallet"
[22]: https://superteam.fun/earn/hackathon/long-tail/ "Official Long Tail hackathon overview"
