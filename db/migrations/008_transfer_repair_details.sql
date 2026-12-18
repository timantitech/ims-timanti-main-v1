-- ============================================================
-- Timanti IMS - Migration 008 (repair details on transfers, weights out per piece)
-- Run AFTER 001-007, in the Supabase SQL editor. Safe to re-run. Nothing existing is changed or deleted.
-- A transfer with reason "repair" records what kind of repair, what needs fixing, the karigar/vendor,
-- the expected return date and cost. Each piece keeps its weights when it was sent (to check on return).
-- ============================================================
alter table public.inventory_transfers
  add column if not exists repair_type text,             -- resize | stone_loose | stone_replace | polish | solder | clasp | engraving | recheck | other
  add column if not exists repair_details text,          -- what needs fixing
  add column if not exists repair_vendor text,           -- karigar / vendor
  add column if not exists repair_expected_date date,
  add column if not exists repair_estimated_cost numeric;

alter table public.inventory_transfer_items
  add column if not exists gross_wt_out numeric,         -- weights when the piece left (grams / carats)
  add column if not exists net_wt_out numeric,
  add column if not exists diamond_wt_out numeric,
  add column if not exists item_note text;               -- per piece: what to fix on this piece
