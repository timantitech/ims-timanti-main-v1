-- ============================================================
-- Timanti IMS - Migration 003 (Phase 3: draft-order sales, made-to-order)
-- ============================================================

create table if not exists public.sales_drafts (
  draft_id text primary key,                 -- numeric Shopify draft order id
  draft_name text,
  status text not null default 'open',       -- open | completed | cancelled
  order_id text,
  created_by text,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  completed_at timestamptz
);

create table if not exists public.mto_orders (
  id uuid primary key default gen_random_uuid(),
  mto_no text unique not null,
  shopify_order_id text,
  shopify_order_name text,
  shopify_line_item_id text,
  variant_sku text,
  design_code text,
  quantity int default 1,
  customer_name text,
  status text not null default 'waiting',    -- waiting | po_created | in_manufacturing | received_hq | cataloguing | allocated | dispatched | cancelled
  po_code text,
  vendor text,
  po_sheet_ref text,
  expected_date date,
  linked_jewelcode text,
  notes text,
  created_by text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create unique index if not exists ux_mto_line on public.mto_orders (shopify_order_id, shopify_line_item_id)
  where shopify_line_item_id is not null and status <> 'cancelled';
create index if not exists ix_mto_status on public.mto_orders (status);

create table if not exists public.mto_events (
  id uuid primary key default gen_random_uuid(),
  mto_id uuid not null references public.mto_orders(id) on delete cascade,
  status text,
  note text,
  actor text,
  created_at timestamptz default now()
);

alter table public.sales_drafts enable row level security;
alter table public.mto_orders   enable row level security;
alter table public.mto_events   enable row level security;
