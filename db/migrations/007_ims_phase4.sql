-- ============================================================
-- Timanti IMS - Migration 007 (Phase 4: returns, exchanges, challans, buy plans, repairs, stock counts)
-- Run AFTER 001-006, in the Supabase SQL editor. Safe to re-run. Nothing existing is deleted.
-- New piece statuses used from here on: locked (buy plan), missing (lost on a transfer / in a stock count).
-- ============================================================

-- ---------- 8. Returns and exchanges ----------
create table if not exists public.inventory_returns (
  id uuid primary key default gen_random_uuid(),
  return_no text unique not null,                 -- RT-20261215-AB12
  kind text not null default 'return',            -- return | exchange
  shopify_order_id text,
  shopify_order_name text,
  shopify_line_item_id text,
  jewelcode text not null,
  reason text not null,
  received_at_location text,
  status text not null default 'qc_pending',      -- qc_pending | approved | on_hold | in_repair
  code_verified boolean default false,            -- the scanned piece belongs to this order
  override_reason text,                           -- admin reason when it did not
  qc_decision text,                               -- approve | hold | repair
  qc_notes text,
  inspected_by text,
  inspected_at timestamptz,
  refund_ref text,                                -- Shopify refund id / note (recorded separately)
  refund_amount numeric,
  refund_recorded_at timestamptz,
  created_by text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists ix_returns_status on public.inventory_returns (status);
create index if not exists ix_returns_order  on public.inventory_returns (shopify_order_id);
create index if not exists ix_returns_code   on public.inventory_returns (jewelcode);

create table if not exists public.inventory_exchanges (
  id uuid primary key default gen_random_uuid(),
  exchange_no text unique not null,               -- EX-20261215-AB12
  return_id uuid references public.inventory_returns(id),
  shopify_order_id text,
  shopify_order_name text,
  old_jewelcode text not null,
  new_jewelcode text,
  old_value numeric,
  credit_value numeric,                           -- old value after the deduction rule
  new_value numeric,
  difference numeric,                             -- > 0 customer pays, < 0 customer is refunded
  deduction_pct numeric,
  status text not null default 'open',            -- open | replacement_allocated | completed | cancelled
  shopify_ref text,                               -- Shopify order edit / draft / refund that settles the difference
  notes text,
  created_by text,
  completed_by text,
  completed_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists ix_exchanges_status on public.inventory_exchanges (status);

-- ---------- 9. Challans (on top of the Phase 2 transfers) ----------
alter table public.inventory_transfers
  add column if not exists challan_no text,
  add column if not exists challan_generated_at timestamptz,
  add column if not exists closed_by text,
  add column if not exists close_note text;
create unique index if not exists ux_transfers_challan on public.inventory_transfers (challan_no) where challan_no is not null;

alter table public.inventory_transfer_items
  add column if not exists condition text,        -- ok | damaged | missing
  add column if not exists condition_note text;

-- transfer statuses now also include: received_with_issues (closed with missing / damaged pieces)

-- ---------- 10a. Buy plans ----------
create table if not exists public.buy_plans (
  id uuid primary key default gen_random_uuid(),
  plan_no text unique not null,                   -- BP-20261215-AB12
  jewelcode text not null,
  customer_name text not null,
  customer_phone text,
  shopify_customer_id text,
  total_amount numeric not null check (total_amount > 0),
  instalments integer,
  instalment_amount numeric,
  paid_amount numeric not null default 0,
  start_date date default current_date,
  due_date date,
  status text not null default 'active',          -- active | completed | released | cancelled
  location_id text,
  notes text,
  created_by text,
  closed_by text,
  closed_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create unique index if not exists ux_buy_plan_active_piece on public.buy_plans (jewelcode) where status = 'active';
create index if not exists ix_buy_plans_status on public.buy_plans (status);

create table if not exists public.buy_plan_payments (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.buy_plans(id) on delete cascade,
  amount numeric not null check (amount > 0),
  method text,                                    -- cash | upi | card | bank
  reference text,
  paid_at timestamptz default now(),
  recorded_by text,
  created_at timestamptz default now()
);
create index if not exists ix_bpp_plan on public.buy_plan_payments (plan_id);

-- ---------- 10b. Repairs ----------
create table if not exists public.repair_jobs (
  id uuid primary key default gen_random_uuid(),
  repair_no text unique not null,                 -- RP-20261215-AB12
  jewelcode text not null,
  source text not null default 'stock',           -- stock | customer | return
  customer_name text,
  shopify_order_id text,
  return_id uuid,
  reason text not null,
  condition_in text,
  vendor text,
  estimated_cost numeric,
  final_cost numeric,
  expected_date date,
  status text not null default 'open',            -- open | with_vendor | returned | closed | cancelled
  previous_status text,                           -- piece status before the job (sold pieces go back to the customer)
  location_id text,
  condition_out text,
  qc_passed boolean,
  created_by text,
  closed_by text,
  closed_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create unique index if not exists ux_repair_open_piece on public.repair_jobs (jewelcode) where status in ('open', 'with_vendor', 'returned');
create index if not exists ix_repair_status on public.repair_jobs (status);

create table if not exists public.repair_events (
  id uuid primary key default gen_random_uuid(),
  repair_id uuid not null references public.repair_jobs(id) on delete cascade,
  status text,
  note text,
  actor text,
  created_at timestamptz default now()
);

-- ---------- 11. Physical stock counts ----------
create table if not exists public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  count_no text unique not null,                  -- SC-20261215-AB12
  location_id text not null,
  status text not null default 'open',            -- open | submitted | applied | cancelled
  expected_total integer default 0,
  scanned_total integer default 0,
  matched integer default 0,
  missing integer default 0,
  unexpected integer default 0,
  duplicates integer default 0,
  notes text,
  created_by text,
  submitted_by text,
  submitted_at timestamptz,
  approved_by text,
  applied_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists ix_stock_counts_loc on public.stock_counts (location_id, status);

create table if not exists public.stock_count_items (
  id uuid primary key default gen_random_uuid(),
  count_id uuid not null references public.stock_counts(id) on delete cascade,
  jewelcode text not null,
  expected boolean not null default false,        -- loaded from IMS when the count started
  expected_status text,
  found_status text,                              -- status / location of an unexpected piece when scanned
  found_location text,
  scan_count integer not null default 0,
  first_scanned_at timestamptz,
  last_scanned_at timestamptz,
  scanned_by text,
  result text,                                    -- matched | missing | unexpected | unknown (set on submit)
  decision text,                                  -- mark_missing | move_here | ignore (supervisor)
  applied boolean default false,
  unique (count_id, jewelcode)
);
create index if not exists ix_sci_count on public.stock_count_items (count_id);

alter table public.inventory_returns   enable row level security;
alter table public.inventory_exchanges enable row level security;
alter table public.buy_plans           enable row level security;
alter table public.buy_plan_payments   enable row level security;
alter table public.repair_jobs         enable row level security;
alter table public.repair_events       enable row level security;
alter table public.stock_counts        enable row level security;
alter table public.stock_count_items   enable row level security;

-- ---------- 12. Reports: helpful indexes ----------
create index if not exists ix_events_time   on public.inventory_events ("timestamp" desc);
create index if not exists ix_pieces_cat    on public.inventory_pieces (category);
