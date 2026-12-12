-- ExitCheck cloud-watch schema (Supabase/Postgres).
-- Run only after configuring a private backend. The service role must never ship in the APK.
create extension if not exists pgcrypto;

create table if not exists public.wallet_links (
  id uuid primary key default gen_random_uuid(),
  wallet_public_key text not null unique,
  network text not null default 'solana:mainnet',
  verified_at timestamptz not null default now(),
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.watches (
  id uuid primary key default gen_random_uuid(),
  wallet_link_id uuid not null references public.wallet_links(id) on delete cascade,
  mint text not null,
  quote_output_mint text not null,
  position_amount_atomic text,
  threshold_rules jsonb not null default '[]'::jsonb,
  poll_policy text not null default 'manual',
  notification_preferences jsonb not null default '{}'::jsonb,
  is_paused boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.watch_observations (
  id uuid primary key default gen_random_uuid(),
  watch_id uuid not null references public.watches(id) on delete cascade,
  market_snapshot jsonb not null,
  quote_snapshot jsonb,
  triggered_rules jsonb not null default '[]'::jsonb,
  provider_status text not null,
  observed_at timestamptz not null default now()
);

create table if not exists public.notification_events (
  id uuid primary key default gen_random_uuid(),
  watch_id uuid not null references public.watches(id) on delete cascade,
  observation_id uuid references public.watch_observations(id) on delete set null,
  message text not null,
  dedupe_key text not null unique,
  delivery_status text not null default 'pending',
  created_at timestamptz not null default now()
);

alter table public.wallet_links enable row level security;
alter table public.watches enable row level security;
alter table public.watch_observations enable row level security;
alter table public.notification_events enable row level security;

-- No anonymous or direct client policies. Access these tables only through the API service role.
