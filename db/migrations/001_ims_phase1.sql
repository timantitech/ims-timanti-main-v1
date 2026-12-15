-- ============================================================
-- Timanti IMS - Migration 001 (Phase 1: piece registry, jewel codes, scanning)
-- Safe to re-run. Run in Supabase SQL editor.
-- ============================================================

create table if not exists public.inventory_pieces (
  jewelcode text primary key,
  variant_sku text,
  title text,
  variant_price numeric default 0,
  location_id text,
  status text default 'available',
  product_class text default 'finished_goods',
  class_physical boolean default true,
  order_id text,
  updated_at timestamptz default now()
);

alter table public.inventory_pieces
  add column if not exists created_at timestamptz default now(),
  add column if not exists design_code text,
  add column if not exists certificate_no text,
  add column if not exists gati_id text,
  add column if not exists gati_ref text,
  add column if not exists ppl_code text,
  add column if not exists po_code text,
  add column if not exists shopify_product_id text,
  add column if not exists shopify_variant_id text,
  add column if not exists gross_wt_grams numeric,
  add column if not exists net_wt_grams numeric,
  add column if not exists diamond_wt_carats numeric,
  add column if not exists diamond_pcs integer,
  add column if not exists metal_quality text,
  add column if not exists metal_tone text,
  add column if not exists category text,
  add column if not exists code_status text default 'verified',   -- verified | unverified | missing
  add column if not exists reserved_draft_id text,
  add column if not exists reserved_until timestamptz,
  add column if not exists transfer_id uuid,
  add column if not exists received_at timestamptz,
  add column if not exists received_by text,
  add column if not exists qr_printed_at timestamptz;

create unique index if not exists ux_pieces_gati_ref on public.inventory_pieces (gati_ref) where gati_ref is not null;
create index if not exists ix_pieces_sku        on public.inventory_pieces (variant_sku);
create index if not exists ix_pieces_loc_status on public.inventory_pieces (location_id, status);
create index if not exists ix_pieces_design     on public.inventory_pieces (design_code);
create index if not exists ix_pieces_gati       on public.inventory_pieces (gati_id);
create index if not exists ix_pieces_codestatus on public.inventory_pieces (code_status);
create index if not exists ix_pieces_order      on public.inventory_pieces (order_id);
create index if not exists ix_pieces_draft      on public.inventory_pieces (reserved_draft_id) where reserved_draft_id is not null;

create table if not exists public.inventory_events (
  id bigserial primary key,
  jewelcode text,
  action text,
  source text,
  metadata jsonb,
  "timestamp" timestamptz default now()
);
create index if not exists ix_events_code on public.inventory_events (jewelcode, "timestamp" desc);

-- Who assigned / verified / changed a jewel code
create table if not exists public.jewel_code_history (
  id uuid primary key default gen_random_uuid(),
  jewelcode_old text,
  jewelcode_new text,
  gati_ref text,
  action text not null,            -- import | assign | verify | change
  actor text,
  reason text,
  created_at timestamptz default now()
);
create index if not exists ix_jch_new on public.jewel_code_history (jewelcode_new);
create index if not exists ix_jch_old on public.jewel_code_history (jewelcode_old);

-- Local cache of Shopify products/variants (filled by the Shopify catalogue import)
create table if not exists public.shopify_variants (
  shopify_variant_id text primary key,       -- gid://shopify/ProductVariant/...
  shopify_product_id text,
  sku text,
  design_code text,
  product_title text,
  gati_id text,                              -- product metafield custom.gati_id
  jewel_code_metafield text,                 -- variant metafield custom.jewel_code
  inventory_item_id text,                    -- gid://shopify/InventoryItem/...
  updated_at timestamptz default now()
);
create index if not exists ix_sv_sku  on public.shopify_variants (sku);
create index if not exists ix_sv_gati on public.shopify_variants (gati_id);

alter table public.jewel_code_history enable row level security;
alter table public.shopify_variants   enable row level security;
