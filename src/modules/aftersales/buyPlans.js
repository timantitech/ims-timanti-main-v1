// Buy plans (Phase 4, item 10): lock one physical piece for a customer while they pay in instalments.
// Rules decided for you:
//  * A locked piece has status "locked": it cannot be put on a draft order, transfer or sold to anyone (Shopify counts it as 0).
//  * Completing needs the full amount paid (an admin can complete early with a reason). The piece then goes ON HOLD for
//    that customer, so it can be invoiced to them with a draft order (the normal Sell flow).
//  * Releasing a lock (customer stopped paying, cancelled) is admin-only and needs a reason. Money already paid is
//    settled outside IMS; the payments stay on record.
const express = require('express')
const db = require('../../../supabase')
const config = require('../../config')
const { asyncHandler, HttpError } = require('../../lib/errors')
const { auth } = require('../../lib/auth')
const { STATUS } = require('../../lib/status')
const svc = require('../../lib/pieceService')
const { now, newNo, getById, claim, money, round2 } = require('../../lib/records')

const router = express.Router()

async function payments(planId) {
  const { data } = await db.from('buy_plan_payments').select('*').eq('plan_id', planId).order('paid_at', { ascending: false })
  return data || []
}
function withProgress(p, pays) {
  const last = pays && pays.length ? pays[0].paid_at : p.created_at
  const overdue = p.status === 'active' && (Date.now() - new Date(last)) / 86400000 > config.afterSales.buyPlanOverdueDays
  const paid = Number(p.paid_amount) || 0, total = Number(p.total_amount) || 0
  return { ...p, balance: round2(total - paid), percent_paid: total ? Math.round(paid / total * 100) : 0, last_payment_at: pays && pays.length ? pays[0].paid_at : null, overdue }
}

async function addPayment(plan, body, actor) {
  const amount = money(body.amount)
  if (!(amount > 0)) throw new HttpError(400, 'Enter a payment amount greater than 0')
  const paid = Number(plan.paid_amount) || 0
  if (round2(paid + amount) > Number(plan.total_amount)) throw new HttpError(422, `That is more than the balance of ${round2(plan.total_amount - paid)}`)
  // conditional on the amount we read, so two payments recorded at once cannot overwrite each other
  const { data: upd, error } = await db.from('buy_plans').update({ paid_amount: round2(paid + amount), updated_at: now() })
    .eq('id', plan.id).eq('status', 'active').eq('paid_amount', plan.paid_amount).select().maybeSingle()
  if (error) throw new Error(error.message)
  if (!upd) throw new HttpError(409, 'The plan changed while recording the payment - reload and try again')
  const { error: pe } = await db.from('buy_plan_payments').insert({ plan_id: plan.id, amount, method: body.method || null, reference: body.reference || null,
    paid_at: body.paid_at || now(), recorded_by: actor })
  if (pe) {
    await db.from('buy_plans').update({ paid_amount: paid, updated_at: now() }).eq('id', plan.id)
    throw new Error(pe.message)
  }
  await svc.logEvent(plan.jewelcode, 'buy_plan_payment', { actor, plan_no: plan.plan_no, amount, paid_total: upd.paid_amount })
  return upd
}

router.get('/', asyncHandler(async (req, res) => {
  let q = db.from('buy_plans').select('*').order('created_at', { ascending: false }).limit(200)
  if (req.query.status) q = q.eq('status', req.query.status)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  const ids = data.map(p => p.id)
  const { data: pays } = ids.length ? await db.from('buy_plan_payments').select('plan_id, paid_at').in('plan_id', ids).order('paid_at', { ascending: false }) : { data: [] }
  res.json({ success: true, plans: data.map(p => withProgress(p, (pays || []).filter(x => x.plan_id === p.id))) })
}))

router.get('/:id', asyncHandler(async (req, res) => {
  const p = await getById('buy_plans', req.params.id, 'Buy plan')
  const pays = await payments(p.id)
  res.json({ success: true, plan: withProgress(p, pays), payments: pays, piece: await svc.getPiece(p.jewelcode, { required: false }) })
}))

// 1-4. Select the piece, link it to the customer's plan, lock it
router.post('/', asyncHandler(async (req, res) => {
  const customer = String(req.body.customer_name || '').trim()
  const total = money(req.body.total_amount)
  if (!customer) throw new HttpError(400, 'Enter the customer name')
  if (!(total > 0)) throw new HttpError(400, 'Enter the total amount of the plan')
  const code = await svc.resolveCode(req.body.jewelcode)
  const piece = await svc.getPiece(code)
  if (piece.status === STATUS.HOLD && piece.held_for && piece.held_for.toLowerCase() !== customer.toLowerCase())
    throw new HttpError(409, `${piece.jewelcode} is on hold for ${piece.held_for}`)
  const instalments = req.body.instalments ? parseInt(req.body.instalments, 10) : null
  const plan = { plan_no: newNo('BP'), jewelcode: piece.jewelcode, customer_name: customer, customer_phone: req.body.customer_phone || null,
    shopify_customer_id: req.body.shopify_customer_id || null, total_amount: total, instalments, instalment_amount: instalments ? round2(total / instalments) : null,
    paid_amount: 0, start_date: req.body.start_date || now().slice(0, 10), due_date: req.body.due_date || null, status: 'active',
    location_id: piece.location_id, notes: req.body.notes || null, created_by: req.actor }
  await svc.transition(piece.jewelcode, { from: [STATUS.AVAILABLE, STATUS.HOLD], to: STATUS.LOCKED, action: 'buy_plan_locked', actor: req.actor,
    patch: { held_for: customer, held_order_ref: plan.plan_no, held_since: now() }, meta: { plan_no: plan.plan_no, customer, total } })
  const { data, error } = await db.from('buy_plans').insert(plan).select().single()
  if (error) {
    await svc.transition(piece.jewelcode, { from: [STATUS.LOCKED], to: piece.status, action: 'buy_plan_rollback', actor: req.actor,
      patch: { held_for: piece.held_for || null, held_order_ref: piece.held_order_ref || null, held_since: piece.held_since || null } }).catch(() => {})
    throw new HttpError(error.code === '23505' ? 409 : 500, error.code === '23505' ? `${piece.jewelcode} already has an active buy plan` : error.message)
  }
  let out = data
  if (req.body.first_payment && money(req.body.first_payment.amount) > 0) out = await addPayment(data, req.body.first_payment, req.actor)
  res.status(201).json({ success: true, plan: withProgress(out, await payments(out.id)) })
}))

// 5. Track instalment progress
router.post('/:id/payments', asyncHandler(async (req, res) => {
  const p = await getById('buy_plans', req.params.id, 'Buy plan')
  if (p.status !== 'active') throw new HttpError(409, `Plan ${p.plan_no} is ${p.status}`)
  const upd = await addPayment(p, req.body, req.actor)
  const pays = await payments(p.id)
  res.status(201).json({ success: true, plan: withProgress(upd, pays), payments: pays })
}))

// 6a. Complete: fully paid -> the piece goes on hold for the customer, ready to invoice with a draft order
router.post('/:id/complete', asyncHandler(async (req, res) => {
  const p = await getById('buy_plans', req.params.id, 'Buy plan')
  if (p.status !== 'active') throw new HttpError(409, `Plan ${p.plan_no} is ${p.status}`)
  const short = round2(Number(p.total_amount) - Number(p.paid_amount || 0))
  const reason = String(req.body.reason || '').trim()
  if (short > 0 && (req.role !== 'admin' || !reason)) throw new HttpError(422, `${short} is still unpaid. An admin can complete early with a reason.`)
  const data = await claim('buy_plans', p.id, ['active'], { status: 'completed', closed_by: req.actor, closed_at: now(), notes: reason ? [p.notes, `Completed early: ${reason}`].filter(Boolean).join(' · ') : p.notes })
  const { after } = await svc.transition(p.jewelcode, { from: [STATUS.LOCKED], to: STATUS.HOLD, action: 'buy_plan_completed', actor: req.actor,
    patch: { held_for: p.customer_name, held_order_ref: p.plan_no, held_since: now() }, meta: { plan_no: p.plan_no, early: short > 0 || undefined, reason: reason || undefined } })
  res.json({ success: true, plan: data, piece: after, next: 'Sell the piece to the customer with a draft order (Sell on the piece).' })
}))

// 6b. Release the lock (admin, with a reason): the piece goes back on sale
router.post('/:id/release', auth('admin'), asyncHandler(async (req, res) => {
  const p = await getById('buy_plans', req.params.id, 'Buy plan')
  if (p.status !== 'active') throw new HttpError(409, `Plan ${p.plan_no} is ${p.status}`)
  const reason = String(req.body.reason || '').trim()
  if (!reason) throw new HttpError(400, 'Give the reason for releasing the lock')
  const data = await claim('buy_plans', p.id, ['active'], { status: 'released', closed_by: req.actor, closed_at: now(), notes: [p.notes, `Released: ${reason}`].filter(Boolean).join(' · ') })
  const { after } = await svc.transition(p.jewelcode, { from: [STATUS.LOCKED], to: STATUS.AVAILABLE, action: 'buy_plan_released', actor: req.actor,
    patch: { held_for: null, held_order_ref: null, held_since: null }, meta: { plan_no: p.plan_no, reason, paid: p.paid_amount } })
  res.json({ success: true, plan: data, piece: after })
}))

module.exports = router
