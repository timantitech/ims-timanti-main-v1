-- ============================================================
-- Timanti IMS - Migration 004 (transfer reason + customer collection hold)
-- Run AFTER 001-003, in the Supabase SQL editor.
-- ============================================================

-- Why a transfer is happening, and who it is for
alter table public.inventory_transfers
  add column if not exists reason text not null default 'stock_move',   -- stock_move | customer_collection | repair
  add column if not exists customer_name text,
  add column if not exists order_ref text;                              -- Shopify order no., invoice or note

do $$
begin
  alter table public.inventory_transfers
    add constraint inventory_transfers_reason_chk check (reason in ('stock_move', 'customer_collection', 'repair'));
exception when duplicate_object then null;
end $$;

-- A piece that arrived for a customer collection is put on HOLD for that customer
alter table public.inventory_pieces
  add column if not exists held_for text,
  add column if not exists held_order_ref text,
  add column if not exists held_since timestamptz;

create index if not exists ix_pieces_held on public.inventory_pieces (status) where status in ('hold', 'repair');

-- Second test location so transfers can be tested between two test locations (KA-TEST -> KA-TEST-2)
-- without touching a live store. Not online-fulfilling, so orders are never allocated from it.
insert into public.inventory_locations (location_id, location_name, city, fulfils_online, is_test) values
  ('KA-TEST-2', 'Testing Location 2', null, false, true)
on conflict (location_id) do nothing;
update public.inventory_locations set is_test = true, fulfils_online = false where location_id in ('KA-TEST', 'KA-TEST-2');

do $$
begin
  insert into public.locations (location_id, location_name, is_active, fulfils_online)
  values ('KA-TEST-2', 'Testing Location 2', true, false)
  on conflict (location_id) do nothing;
  -- The live order-paid handler allocates from locations where fulfils_online = true.
  -- Test locations must never be picked for a real customer order.
  update public.locations set fulfils_online = false where location_id in ('KA-TEST', 'KA-TEST-2');
exception when others then
  raise notice 'legacy locations table not updated: %', sqlerrm;
end $$;

-- Barcode printed on the piece's tag (e.g. the Gati tag number), so scanning the tag finds the piece
alter table public.inventory_pieces add column if not exists tag_barcode text;
create unique index if not exists ux_pieces_tag_barcode on public.inventory_pieces (tag_barcode) where tag_barcode is not null;
