-- ============================================================
-- Timanti IMS - Migration 002 (Phase 2: locations, transfers, Shopify sync)
-- ============================================================

create table if not exists public.inventory_locations (
  location_id text primary key,              -- MH-HQ, KA-HSR, KA-TEST
  location_name text not null,
  city text,
  is_active boolean default true,
  fulfils_online boolean default false,
  is_test boolean default false,
  shopify_location_id text,                  -- gid://shopify/Location/... (needed for stock sync)
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Locations: take YOUR real locations from the live "locations" table (same codes the live app uses).
-- Only if that table does not exist, fall back to the default stores.
do $$
begin
  insert into public.inventory_locations (location_id, location_name, fulfils_online, is_active, is_test)
  select location_id, coalesce(location_name, location_id), coalesce(fulfils_online, false), coalesce(is_active, true), false
  from public.locations
  on conflict (location_id) do nothing;
exception when undefined_table then
  insert into public.inventory_locations (location_id, location_name, city, fulfils_online, is_test) values
    ('MH-HQ',  'Mumbai Headquarters',   'Mumbai',    true, false),
    ('KA-HSR', 'Bengaluru Store (HSR)', 'Bengaluru', true, false)
  on conflict (location_id) do nothing;
end $$;

-- The test location (never used for online orders)
insert into public.inventory_locations (location_id, location_name, city, fulfils_online, is_test) values
  ('KA-TEST', 'Testing Location', null, false, true)
on conflict (location_id) do nothing;
update public.inventory_locations set is_test = true, fulfils_online = false where location_id = 'KA-TEST';

-- Live "locations" table: the ONLY row this file may add is KA-TEST, switched off for online orders,
-- so the live order-paid handler can never allocate a real order to a test piece.
do $$
begin
  insert into public.locations (location_id, location_name, is_active, fulfils_online)
  values ('KA-TEST', 'Testing Location', true, false)
  on conflict (location_id) do nothing;
exception when others then
  raise notice 'legacy locations table not updated: %', sqlerrm;
end $$;

create table if not exists public.inventory_transfers (
  id uuid primary key default gen_random_uuid(),
  transfer_no text unique not null,
  from_location text not null,
  to_location text not null,
  status text not null default 'draft',      -- draft | in_transit | partially_received | received | cancelled
  notes text,
  created_by text,
  dispatched_by text,
  dispatched_at timestamptz,
  received_by text,
  completed_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists public.inventory_transfer_items (
  id uuid primary key default gen_random_uuid(),
  transfer_id uuid not null references public.inventory_transfers(id) on delete cascade,
  jewelcode text not null,
  status text not null default 'listed',     -- listed | in_transit | received
  scanned_out_at timestamptz,
  scanned_in_at timestamptz,
  scanned_out_by text,
  scanned_in_by text,
  unique (transfer_id, jewelcode)
);
create index if not exists ix_tri_code on public.inventory_transfer_items (jewelcode);

-- Stock views
create or replace view public.inventory_stock_summary as
  select location_id, status, count(*)::int as pieces
  from public.inventory_pieces group by location_id, status;

create or replace view public.inventory_available_by_variant as
  select variant_sku, location_id, count(*)::int as available
  from public.inventory_pieces where status = 'available' group by variant_sku, location_id;

-- Shopify sync queue + webhook idempotency
create table if not exists public.sync_jobs (
  id uuid primary key default gen_random_uuid(),
  variant_sku text not null,
  location_id text not null,
  status text not null default 'pending',    -- pending | processing | done | failed | skipped
  attempts int not null default 0,
  next_attempt_at timestamptz default now(),
  last_error text,
  quantity_sent int,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create unique index if not exists ux_sync_pending on public.sync_jobs (variant_sku, location_id) where status = 'pending';
create index if not exists ix_sync_due on public.sync_jobs (status, next_attempt_at);

create table if not exists public.webhook_events (
  event_id text primary key,
  topic text,
  shop text,
  payload jsonb,
  status text not null default 'received',   -- received | processing | done | failed
  attempts int not null default 0,
  error text,
  received_at timestamptz default now(),
  updated_at timestamptz default now(),
  processed_at timestamptz
);
create index if not exists ix_we_status on public.webhook_events (status, updated_at);

alter table public.inventory_locations      enable row level security;
alter table public.inventory_transfers      enable row level security;
alter table public.inventory_transfer_items enable row level security;
alter table public.sync_jobs                enable row level security;
alter table public.webhook_events           enable row level security;
