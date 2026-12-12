# Architecture notes

```text
ExitCheck Android APK (Expo / React Native / TypeScript)
  ├─ Check UI ── exact mint ───────────────┐
  ├─ Quote rehearsal ─ Jupiter quote API   │
  ├─ Positions ─ MWA + public wallet addr  │
  ├─ Watch / Activity ─ AsyncStorage       │
  └─ MWA message signature ────────────────┤
                                           ▼
                                  ExitCheck Node API
                                    ├─ Solana RPC
                                    ├─ CoinGecko / GeckoTerminal
                                    ├─ Jupiter Swap V2 /order
                                    ├─ nonce + Ed25519 verification
                                    └─ Supabase schema supplied; CRUD/worker not enabled
```

## Source boundaries

- **Solana RPC** answers account facts and wallet balances. It does not establish CoinGecko indexing or Jupiter route availability.
- **CoinGecko/GeckoTerminal** answers indexed metadata and market/pool context. It does not quote the user’s amount or guarantee depth.
- **Jupiter** answers a route estimate for a specific mint pair and exact atomic input amount. A quote is not a trade or a guarantee that it will remain executable.
- **MWA** asks the installed wallet to authorize or sign. Authorization, a message signature, and a transaction signature are distinct user actions.

## Amount rules

Token quantity inputs and provider amounts are integer strings in atomic units. `shared/amounts.mjs` performs human-to-atomic conversions with `BigInt`, rejects over-precision and exponent notation, and calculates route comparison from integer strings. Floating-point conversion is only used to format display text.

## Backend security boundary

The CoinGecko and Jupiter credentials remain on the backend. The Android client knows only the API base URL and a public RPC endpoint fallback. Signature verification reconstructs the Ed25519 public key from the wallet's base58 address and verifies the exact stored nonce message. Sessions are short-lived HMAC tokens; replace the development fallback secret before deployment. This source drop does not claim cloud watch persistence or push delivery.
