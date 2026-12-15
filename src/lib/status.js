// Piece lifecycle states
const STATUS = {
  PENDING_RECEIPT: 'pending_receipt', // known from Gati, not yet scanned into a location
  AVAILABLE: 'available',
  RESERVED: 'reserved',               // in a draft order, or packed on a transfer
  ALLOCATED: 'allocated',             // tied to a Shopify order, not yet shipped
  IN_TRANSIT: 'in_transit',
  SOLD: 'sold',
  REPAIR: 'repair',
  RETURNED_QC: 'returned_qc',         // Phase 4: came back from a customer, waiting for inspection
  HOLD: 'hold',
  LOCKED: 'locked',                   // Phase 4: locked for a customer buy plan (instalments)
  MISSING: 'missing'                  // Phase 4: not found on a transfer or in an approved stock count
}

// DECISION (Phase 2, "decide before coding"):
// Shopify "available" at a location = number of pieces with status AVAILABLE at that location.
// Reserved, allocated, in-transit, sold, repair, returned_qc, hold, locked, missing and pending_receipt all count as 0.
// Shopify itself also decrements on a paid order, but we always send an ABSOLUTE quantity
// (inventorySetQuantities), so there is no double-decrement.
const SHOPIFY_AVAILABLE_STATUSES = [STATUS.AVAILABLE]

// Statuses of a piece that is physically on the shelf at its location (what a stock count expects to find there)
const PHYSICALLY_PRESENT = [STATUS.AVAILABLE, STATUS.RESERVED, STATUS.ALLOCATED, STATUS.HOLD, STATUS.REPAIR, STATUS.RETURNED_QC, STATUS.LOCKED]
// Statuses that count as "in stock" for reports (owned by Timanti and not sold)
const IN_STOCK = [STATUS.AVAILABLE, STATUS.RESERVED, STATUS.ALLOCATED, STATUS.HOLD, STATUS.REPAIR, STATUS.RETURNED_QC, STATUS.LOCKED, STATUS.IN_TRANSIT]

// Why a transfer happens, and what status its pieces get when they are scanned in at the destination.
// customer_collection -> HOLD so the piece cannot be sold to anyone else (Shopify counts it as 0).
// repair              -> REPAIR, also not for sale until it is marked back from repair.
const TRANSFER_REASONS = {
  stock_move: { label: 'Stock move', arrivesAs: STATUS.AVAILABLE },
  customer_collection: { label: 'Customer collection', arrivesAs: STATUS.HOLD },
  repair: { label: 'Repair', arrivesAs: STATUS.REPAIR }
}

// Return / QC decisions (Phase 4). A returned piece is only for sale again after "approve".
const QC_DECISIONS = {
  approve: STATUS.AVAILABLE,   // approved for resale
  hold: STATUS.HOLD,           // keep aside (e.g. waiting for a decision)
  repair: STATUS.REPAIR        // needs work: a repair job is opened
}

module.exports = { STATUS, SHOPIFY_AVAILABLE_STATUSES, PHYSICALLY_PRESENT, IN_STOCK, TRANSFER_REASONS, QC_DECISIONS }
