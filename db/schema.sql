-- KOPciuszek UK — schemat PostgreSQL (Supabase)
-- Wklej całość w Supabase: SQL Editor -> New query -> Run.
-- Serwer łączy się kluczem service_role (tylko po stronie serwera),
-- dlatego włączamy RLS bez polityk publicznych: anon/authenticated
-- nie mają dostępu, service_role omija RLS.

create extension if not exists pgcrypto;

create table if not exists public.users (
  id uuid primary key,
  email text not null unique,
  password_hash text not null,
  username text not null unique,
  city text default '',
  bio text default '',
  role text not null default 'user' check (role in ('user','admin')),
  created_at timestamptz not null default now(),
  stripe_account_id text,
  stripe_charges_enabled boolean not null default false,
  stripe_payouts_enabled boolean not null default false,
  deleted_at timestamptz
);

create table if not exists public.listings (
  id uuid primary key,
  seller_id uuid references public.users(id) on delete set null,
  seller_name text not null,
  title text not null,
  category text not null check (category in ('damskie','meskie','dzieciece','buty','akcesoria')),
  condition text not null,
  brand text default '',
  size text default '',
  price_pence integer not null check (price_pence >= 50),
  city text default '',
  description text default '',
  delivery text not null default 'oba' check (delivery in ('wysylka','odbior','oba')),
  status text not null default 'aktywne' check (status in ('aktywne','sprzedane','zakonczone')),
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  sale_type text not null default 'kup_teraz' check (sale_type in ('kup_teraz','aukcja')),
  auction_ends_at timestamptz
);

create table if not exists public.bids (
  id uuid primary key,
  listing_id uuid not null references public.listings(id) on delete cascade,
  bidder_id uuid not null references public.users(id) on delete cascade,
  bidder_name text not null default '',
  amount_pence integer not null check (amount_pence >= 50),
  created_at timestamptz not null default now()
);

create table if not exists public.listing_images (
  id uuid primary key,
  listing_id uuid not null references public.listings(id) on delete cascade,
  mime_type text not null,
  data_base64 text not null,
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.favourites (
  id uuid primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  listing_id uuid not null references public.listings(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_id, listing_id)
);

create table if not exists public.threads (
  id uuid primary key,
  listing_id uuid not null references public.listings(id) on delete cascade,
  buyer_id uuid not null references public.users(id) on delete cascade,
  seller_id uuid not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (listing_id, buyer_id)
);

create table if not exists public.messages (
  id uuid primary key,
  thread_id uuid not null references public.threads(id) on delete cascade,
  sender_id uuid not null references public.users(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.orders (
  id uuid primary key,
  listing_id uuid not null references public.listings(id),
  buyer_id uuid not null references public.users(id),
  seller_id uuid not null references public.users(id),
  price_pence integer not null,
  commission_pence integer not null,
  status text not null default 'testowe_oplacone',
  created_at timestamptz not null default now(),
  stripe_session_id text,
  paid_at timestamptz,
  payment_due_at timestamptz,
  payout_type text not null default 'reczna' check (payout_type in ('reczna','automatyczna'))
);

create index if not exists listings_status_created_idx on public.listings (status, created_at desc);
create index if not exists listings_seller_idx on public.listings (seller_id);
create index if not exists listings_auction_idx on public.listings (sale_type, status, auction_ends_at);
create index if not exists listing_images_listing_idx on public.listing_images (listing_id, position);
create index if not exists messages_thread_idx on public.messages (thread_id, created_at);
create index if not exists bids_listing_amount_idx on public.bids (listing_id, amount_pence desc, created_at desc);
create index if not exists bids_bidder_idx on public.bids (bidder_id);

alter table public.users enable row level security;
alter table public.listings enable row level security;
alter table public.listing_images enable row level security;
alter table public.favourites enable row level security;
alter table public.threads enable row level security;
alter table public.messages enable row level security;
alter table public.orders enable row level security;
alter table public.bids enable row level security;
grant all on public.bids to service_role;
-- Brak polityk = brak dostępu dla anon/authenticated. Serwer (service_role) działa normalnie.

-- =====================================================================
-- MIGRACJA: aukcje (dla istniejącej bazy produkcyjnej)
-- Wklej CAŁY blok poniżej w Supabase: SQL Editor -> New query -> Run.
-- Blok jest idempotentny — można go uruchomić ponownie bez szkody.
-- Do czasu uruchomienia migracji zwykłe ogłoszenia, logowanie, czat
-- i zamówienia działają jak dotąd, a wystawienie aukcji/licytacja
-- zwraca czytelny błąd 503 o potrzebnej aktualizacji bazy.
-- =====================================================================
alter table public.listings add column if not exists sale_type text not null default 'kup_teraz';
alter table public.listings add column if not exists auction_ends_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'listings_sale_type_check') then
    alter table public.listings
      add constraint listings_sale_type_check check (sale_type in ('kup_teraz','aukcja'));
  end if;
end $$;

alter table public.listings drop constraint if exists listings_status_check;
alter table public.listings
  add constraint listings_status_check check (status in ('aktywne','sprzedane','zakonczone'));

create table if not exists public.bids (
  id uuid primary key,
  listing_id uuid not null references public.listings(id) on delete cascade,
  bidder_id uuid not null references public.users(id) on delete cascade,
  bidder_name text not null default '',
  amount_pence integer not null check (amount_pence >= 50),
  created_at timestamptz not null default now()
);

create index if not exists listings_auction_idx on public.listings (sale_type, status, auction_ends_at);
create index if not exists bids_listing_amount_idx on public.bids (listing_id, amount_pence desc, created_at desc);
create index if not exists bids_bidder_idx on public.bids (bidder_id);

alter table public.bids enable row level security;
grant usage on schema public to service_role;
grant all on public.bids to service_role;
-- ===================== KONIEC MIGRACJI: aukcje =====================

-- =====================================================================
-- MIGRACJA: płatności Stripe (dla istniejącej bazy produkcyjnej)
-- Wklej CAŁY blok poniżej w Supabase: SQL Editor -> New query -> Run.
-- Blok jest idempotentny — można go uruchomić ponownie bez szkody.
-- Uruchom PRZED wklejeniem kluczy Stripe do Railway. Do czasu migracji
-- ogłoszenia, czat, licytacje i zamówienia testowe działają jak dotąd,
-- a próba płatności Stripe zwraca czytelny błąd 503 o migracji.
-- =====================================================================
alter table public.orders add column if not exists stripe_session_id text;
alter table public.orders add column if not exists paid_at timestamptz;
alter table public.orders add column if not exists payment_due_at timestamptz;

create index if not exists orders_stripe_session_idx on public.orders (stripe_session_id);
create index if not exists orders_status_due_idx on public.orders (status, payment_due_at);
-- ================= KONIEC MIGRACJI: płatności Stripe =================

-- =====================================================================
-- MIGRACJA: paczki Parcel2Go (dla istniejącej bazy produkcyjnej)
-- Wklej CAŁY blok poniżej w Supabase: SQL Editor -> New query -> Run.
-- Blok jest idempotentny — można go uruchomić ponownie bez szkody.
-- Uruchom PRZED wklejeniem kluczy Parcel2Go do Railway. Do czasu migracji
-- ogłoszenia, płatności i asystent paczek działają jak dotąd, a próba
-- zamówienia prawdziwej paczki zwraca czytelny błąd 503 o migracji.
-- =====================================================================
create table if not exists public.parcels (
  id uuid primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  status text not null default 'oczekuje_platnosci'
    check (status in ('oczekuje_platnosci','oplacona','etykieta_gotowa','blad_rezerwacji')),
  service_slug text not null,
  service_name text not null default '',
  collection_date text,
  label_price_pence integer not null default 0,
  markup_pence integer not null default 0,
  total_pence integer not null default 0,
  weight_kg text, length_cm text, width_cm text, height_cm text,
  value_pence integer not null default 0,
  export_reason text not null default 'prezent',
  sender_json text not null default '{}',
  recipient_json text not null default '{}',
  contents_json text not null default '{}',
  stripe_session_id text,
  paid_at timestamptz,
  p2g_order_id text,
  p2g_order_line_id text,
  p2g_hash text,
  label_url text,
  tracking_stage text,
  tracking_json text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);

create index if not exists parcels_user_idx on public.parcels (user_id, created_at desc);
create index if not exists parcels_p2g_line_idx on public.parcels (p2g_order_line_id);

alter table public.parcels enable row level security;
grant usage on schema public to service_role;
grant all on public.parcels to service_role;
-- ================= KONIEC MIGRACJI: paczki Parcel2Go =================

-- =====================================================================
-- MIGRACJA: Stripe Connect (dla istniejącej bazy produkcyjnej)
-- Wklej CAŁY blok poniżej w Supabase: SQL Editor -> New query -> Run.
-- Blok jest idempotentny — można go uruchomić ponownie bez szkody.
-- Do czasu migracji sprzedaż i płatności działają jak dotąd (wypłaty
-- ręczne), a podłączenie konta wypłat zwraca czytelny błąd 503.
-- =====================================================================
alter table public.users add column if not exists stripe_account_id text;
alter table public.users add column if not exists stripe_charges_enabled boolean not null default false;
alter table public.users add column if not exists stripe_payouts_enabled boolean not null default false;
alter table public.orders add column if not exists payout_type text not null default 'reczna';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'orders_payout_type_check') then
    alter table public.orders
      add constraint orders_payout_type_check check (payout_type in ('reczna','automatyczna'));
  end if;
end $$;

create unique index if not exists users_stripe_account_idx
  on public.users (stripe_account_id) where stripe_account_id is not null;
-- ================= KONIEC MIGRACJI: Stripe Connect =================

-- =====================================================================
-- MIGRACJA: moderacja i usuwanie konta (Google Play) — istniejąca baza
-- Wklej CAŁY blok poniżej w Supabase: SQL Editor -> New query -> Run.
-- Blok jest idempotentny — można go uruchomić ponownie bez szkody.
-- Do czasu migracji ogłoszenia, czat i płatności działają jak dotąd,
-- a zgłaszanie/blokowanie zwraca czytelny błąd 503 o migracji.
-- =====================================================================
alter table public.users add column if not exists deleted_at timestamptz;

create table if not exists public.reports (
  id uuid primary key,
  reporter_id uuid references public.users(id) on delete set null,
  target_type text not null check (target_type in ('listing','user','thread','message')),
  target_id uuid not null,
  target_user_id uuid references public.users(id) on delete set null,
  listing_id uuid references public.listings(id) on delete set null,
  thread_id uuid references public.threads(id) on delete set null,
  reason text not null check (reason in ('oszustwo','nieodpowiednie_zdjecia','spam','obrazliwe_tresci','zakazany_towar','inne')),
  description text not null default '',
  status text not null default 'nowe' check (status in ('nowe','zalatwione')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create table if not exists public.blocks (
  id uuid primary key,
  blocker_id uuid not null references public.users(id) on delete cascade,
  blocked_id uuid not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create index if not exists reports_status_created_idx on public.reports (status, created_at desc);
create index if not exists reports_target_user_idx on public.reports (target_user_id);
create index if not exists blocks_blocker_idx on public.blocks (blocker_id);
create index if not exists blocks_blocked_idx on public.blocks (blocked_id);

alter table public.reports enable row level security;
alter table public.blocks enable row level security;
grant usage on schema public to service_role;
grant all on public.reports to service_role;
grant all on public.blocks to service_role;
-- ============ KONIEC MIGRACJI: moderacja i usuwanie konta ============
