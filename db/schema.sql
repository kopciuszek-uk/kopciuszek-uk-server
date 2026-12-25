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
  created_at timestamptz not null default now()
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
  status text not null default 'aktywne' check (status in ('aktywne','sprzedane')),
  is_demo boolean not null default false,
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
  created_at timestamptz not null default now()
);

create index if not exists listings_status_created_idx on public.listings (status, created_at desc);
create index if not exists listings_seller_idx on public.listings (seller_id);
create index if not exists listing_images_listing_idx on public.listing_images (listing_id, position);
create index if not exists messages_thread_idx on public.messages (thread_id, created_at);

alter table public.users enable row level security;
alter table public.listings enable row level security;
alter table public.listing_images enable row level security;
alter table public.favourites enable row level security;
alter table public.threads enable row level security;
alter table public.messages enable row level security;
alter table public.orders enable row level security;
-- Brak polityk = brak dostępu dla anon/authenticated. Serwer (service_role) działa normalnie.
