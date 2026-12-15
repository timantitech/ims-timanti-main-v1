-- ============================================================
-- Timanti IMS - Migration 005 (audit log for "received stock" confirmations)
-- Run AFTER 001-004, in the Supabase SQL editor. Safe to re-run.
-- The receive screen still works without this table, but then there is no history and no
-- protection against the same confirmation being submitted twice.
-- ============================================================
create table if not exists public.shopify_receipts (
  id uuid primary key default gen_random_uuid(),
  request_id text not null unique,            -- one per confirmation click; blocks double submits
  shopify_variant_id text not null,
  sku text,
  jewel_code text,
  product_title text,
  from_location_id text,                      -- Shopify location GID stock was also taken from (optional)
  from_location_name text,
  to_location_id text not null,
  to_location_name text,
  quantity integer not null check (quantity > 0),
  from_before integer, from_after integer,
  to_before integer, to_after integer,
  actor text,
  created_at timestamptz not null default now()
);
-- already ran an earlier version of this file? this line fixes it
alter table public.shopify_receipts alter column from_location_id drop not null;

create index if not exists ix_shopify_receipts_created on public.shopify_receipts (created_at desc);
