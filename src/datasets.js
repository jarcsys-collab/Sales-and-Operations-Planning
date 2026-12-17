// Dataset registry: every dataset the Integration page can refresh.
// mode "snapshot"    → full pull each run; records not seen in a full run are marked inactive.
// mode "incremental" → pulls only rows after the stored cursor (e.g. Entry No.), then upserts.
//
// BC field names below match the default OData field names of the standard pages/queries.
// If your BC admin publishes web services with different names, change them here only.

module.exports = [
  {
    id: 'monday_products',
    source: 'monday',
    label: 'Product Master',
    description: 'Business unit, division, supplier, category, UOM, lead time, MOQ, MOV, shelf life',
    collection: 'ref_products',
    mode: 'snapshot',
    key: ['productId'],
  },
  {
    id: 'bc_items',
    source: 'bc',
    label: 'Items',
    description: 'Item card: description, base UOM, vendor, blocked flag',
    collection: 'bc_items',
    mode: 'snapshot',
    service: process.env.BC_SVC_ITEMS || 'items',
    key: ['itemNo'],
    map: r => ({
      itemNo: r.No ?? r.number,
      description: r.Description ?? r.displayName,
      baseUom: r.Base_Unit_of_Measure ?? r.baseUnitOfMeasureCode,
      vendorNo: r.Vendor_No ?? null,
      blocked: !!(r.Blocked ?? r.blocked),
    }),
  },
  {
    id: 'bc_inventory_lots',
    source: 'bc',
    label: 'Inventory by Location & Lot',
    description: 'Open item ledger entries: remaining qty per warehouse, lot and expiry (Near Ex / Good Stock)',
    collection: 'bc_inventory_lots',
    mode: 'snapshot',
    service: process.env.BC_SVC_INVENTORY || 'OpenItemLedgerEntries',
    filter: 'Open eq true',
    key: ['itemNo', 'location', 'lotNo'],
    map: r => ({
      itemNo: r.Item_No,
      location: r.Location_Code,
      lotNo: r.Lot_No || '(no lot)',
      expirationDate: r.Expiration_Date && r.Expiration_Date !== '0001-01-01' ? r.Expiration_Date : null,
      remainingQty: Number(r.Remaining_Quantity) || 0,
    }),
    // several open entries can share item+location+lot → sum them before upsert
    aggregate: { sum: ['remainingQty'] },
  },
  {
    id: 'bc_item_ledger',
    source: 'bc',
    label: 'Item Ledger (Sales & Issuances)',
    description: 'Posted sales, bidding and issuance-slip movements used for run rates',
    collection: 'bc_item_ledger',
    mode: 'incremental',
    service: process.env.BC_SVC_LEDGER || 'ItemLedgerEntries',
    cursorField: 'entryNo',
    cursorBcField: 'Entry_No',
    lookbackMonths: Number(process.env.BC_LEDGER_LOOKBACK_MONTHS || 7),
    dateBcField: 'Posting_Date',
    key: ['entryNo'],
    map: r => ({
      entryNo: Number(r.Entry_No),
      itemNo: r.Item_No,
      postingDate: r.Posting_Date,
      entryType: r.Entry_Type,
      documentType: r.Document_Type,
      documentNo: r.Document_No,
      location: r.Location_Code,
      lotNo: r.Lot_No || null,
      quantity: Number(r.Quantity) || 0,
      customerNo: r.Source_No ?? null,
    }),
  },
  {
    id: 'bc_open_purchases',
    source: 'bc',
    label: 'Open Purchase Lines',
    description: 'Outstanding PO quantities and expected receipt dates (In-Transit)',
    collection: 'bc_open_purchases',
    mode: 'snapshot',
    service: process.env.BC_SVC_PURCHASES || 'PurchaseLines',
    filter: "Document_Type eq 'Order' and Outstanding_Quantity gt 0",
    key: ['documentNo', 'lineNo'],
    map: r => ({
      documentNo: r.Document_No,
      lineNo: Number(r.Line_No),
      itemNo: r.No,
      location: r.Location_Code,
      outstandingQty: Number(r.Outstanding_Quantity) || 0,
      expectedReceiptDate: r.Expected_Receipt_Date || null,
    }),
  },
  // ---- JARC Fabric (read-only API of the JARC database: BC sales and inventory, all companies) ----
  {
    id: 'fabric_inventory',
    source: 'fabric',
    label: 'Inventory by Location & Lot',
    description: 'Open item ledger entries from JARC Fabric: remaining qty per company, warehouse, lot and expiry',
    collection: 'fabric_inventory_lots',
    mode: 'snapshot',
    fabric: {
      dataset: 'inventory',
      fields: ['Company', 'Entry_No', 'Item_No', 'Location_Code', 'Lot_No', 'Expiration_Date', 'Remaining_Quantity', 'Unit_of_Measure_Code'],
    },
    key: ['company', 'itemNo', 'location', 'lotNo'],
    map: r => ({
      company: r.Company,
      itemNo: r.Item_No,
      location: r.Location_Code,
      lotNo: r.Lot_No || '(no lot)',
      expirationDate: r.Expiration_Date ? String(r.Expiration_Date).slice(0, 10) : null,
      remainingQty: Number(r.Remaining_Quantity) || 0, // base unit of measure
    }),
    aggregate: { sum: ['remainingQty'] },
  },
  {
    id: 'fabric_sales',
    source: 'fabric',
    label: 'Sales Invoices (Regular & Bidding)',
    description: 'Invoice and credit memo lines from JARC Fabric, in base UOM, used for run rates',
    collection: 'fabric_sales',
    mode: 'incremental',
    cursorField: 'postingDate',
    fabric: {
      dataset: 'sales',
      dated: true,
      lookbackMonths: Number(process.env.FABRIC_SALES_LOOKBACK_MONTHS || 7),
      overlapDays: 35, // re-read recent weeks so late cancellations / credit memos are picked up
      fields: ['Company', 'invoice_id', 'Line_No', 'Data_Table', 'invoice_date', 'invoice_item_id', 'customer_id',
        'invoice_item_quantity_uom_item_base', 'sales_type', 'is_invoice_cancelled', 'Location_Code'],
    },
    key: ['company', 'invoiceNo', 'lineNo', 'docType'],
    map: r => ({
      company: r.Company,
      invoiceNo: r.invoice_id,
      lineNo: Number(r.Line_No),
      docType: r.Data_Table === 'Credit Memo' ? 'Credit Memo' : 'Invoice',
      postingDate: r.invoice_date ? String(r.invoice_date).slice(0, 10) : null,
      itemNo: r.invoice_item_id,
      customerNo: r.customer_id,
      location: r.Location_Code || null,
      salesType: r.sales_type || null, // Regular / Bidding
      quantity: Number(r.invoice_item_quantity_uom_item_base) || 0, // base UOM; credit memos carry their own sign
      cancelled: r.is_invoice_cancelled === true || r.is_invoice_cancelled === 'True' || r.is_invoice_cancelled === 'true',
    }),
  },
];
