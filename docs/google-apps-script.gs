/**
 * Google Sheets <-> IMS (made-to-order POs). Paste into Extensions > Apps Script of your PO sheet.
 * 1) Deploy > New deployment > Web app (execute as you, access: anyone with the link) and put the URL in PO_SHEET_WEBHOOK_URL on Render.
 *    IMS then POSTs { event: "created" | "status" | "allocated", mto: {...} } to it.
 * 2) To push PO details back, call setPo(mtoId, poCode, vendor) from a button or onEdit trigger.
 */
const IMS_URL = 'https://YOUR-RENDER-URL.onrender.com'
const IMS_KEY = 'YOUR_IMS_STAFF_API_KEY'   // store in Script Properties for real use

function doPost(e) {
  const { event, mto } = JSON.parse(e.postData.contents)
  const sh = SpreadsheetApp.getActive().getSheetByName('MTO') || SpreadsheetApp.getActive().insertSheet('MTO')
  if (sh.getLastRow() === 0) sh.appendRow(['MTO no', 'Order', 'SKU', 'Qty', 'Customer', 'Status', 'PO', 'Vendor', 'Piece', 'Updated', 'MTO id'])
  const ids = sh.getRange(2, 11, Math.max(sh.getLastRow() - 1, 1), 1).getValues().flat()
  const row = [mto.mto_no, mto.shopify_order_name || mto.shopify_order_id, mto.variant_sku, mto.quantity, mto.customer_name, mto.status, mto.po_code, mto.vendor, mto.linked_jewelcode, new Date(), mto.id]
  const i = ids.indexOf(mto.id)
  if (i >= 0) sh.getRange(i + 2, 1, 1, row.length).setValues([row]); else sh.appendRow(row)
  return ContentService.createTextOutput('ok')
}

function setPo(mtoId, poCode, vendor) {
  UrlFetchApp.fetch(`${IMS_URL}/api/ims/mto/${mtoId}/po`, {
    method: 'post', contentType: 'application/json',
    headers: { 'x-ims-key': IMS_KEY, 'x-staff-name': 'PO sheet' },
    payload: JSON.stringify({ po_code: poCode, vendor: vendor })
  })
}
