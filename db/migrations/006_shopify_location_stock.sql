-- ============================================================
-- Timanti IMS - Migration 006 (IMS copy of Shopify stock, per variant per location)
-- Run AFTER 001-005, in the Supabase SQL editor. Safe to re-run. Nothing existing is changed or deleted.
-- Shopify stays the source of truth: every confirmed "Receive stock" writes the numbers Shopify reports
-- back into this table, and the "Save to IMS database" button on the Locations page refreshes all of it.
-- ============================================================
create table if not exists public.shopify_location_stock (
  shopify_variant_id  text not null,
  shopify_location_id text not null,
  location_name       text,
  ims_location_id     text,            -- the IMS location this Shopify location is mapped to, when mapped
  sku                 text,
  jewel_code          text,
  product_title       text,
  variant_title       text,
  available           integer not null default 0,
  committed           integer not null default 0,
  on_hand             integer not null default 0,
  updated_at          timestamptz not null default now(),
  primary key (shopify_variant_id, shopify_location_id)
);
create index if not exists ix_sls_location on public.shopify_location_stock (shopify_location_id);
create index if not exists ix_sls_sku      on public.shopify_location_stock (sku);
create index if not exists ix_sls_jewel    on public.shopify_location_stock (jewel_code);
