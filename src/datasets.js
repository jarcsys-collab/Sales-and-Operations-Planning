// Dataset registry: every dataset the Integration page can refresh.
// mode "snapshot"    → full pull each run; records not seen in a full run are marked inactive.
// mode "incremental" → pulls only rows after the stored cursor (e.g. Entry No.), then upserts.
//
// BC field names below match the default OData field names of the standard pages/queries.
// If your BC admin publishes web services with different names, change them here only.

// BC OData writes some option values with escaped characters (Negative_x0020_Adjmt.) → plain text
const opt = v => (v == null ? v : String(v).replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16))).trim());
const bcDate = v => (v && !String(v).startsWith('0001-01-01') ? String(v).slice(0, 10) : null);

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
    bcApi: true, // standard API v2.0, nothing to publish in BC
    service: 'items',
    key: ['company', 'itemNo'],
    map: r => ({
      company: r._company || 'DEMO',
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
    description: 'Item ledger entries with stock left: remaining qty per company, warehouse, lot and expiry (Near Ex / Good Stock)',
    collection: 'bc_inventory_lots',
    mode: 'snapshot',
    service: process.env.BC_SVC_INVENTORY || 'JARCItemLedgerEntry',
    filter: 'Remaining_Quantity ne 0',
    key: ['company', 'itemNo', 'location', 'lotNo'],
    map: r => ({
      company: r._company || 'DEMO',
      itemNo: r.Item_No,
      location: r.Location_Code,
      lotNo: r.Lot_No || '(no lot)',
      expirationDate: bcDate(r.Expiration_Date),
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
    service: process.env.BC_SVC_LEDGER || 'JARCItemLedgerEntry',
    cursorField: 'entryNo',
    cursorBy: 'company', // each company numbers its own entries
    cursorBcField: 'Entry_No',
    lookbackMonths: Number(process.env.BC_LEDGER_LOOKBACK_MONTHS || 7),
    dateBcField: 'Posting_Date',
    key: ['company', 'entryNo'],
    map: r => ({
      company: r._company || 'DEMO',
      entryNo: Number(r.Entry_No),
      itemNo: r.Item_No,
      postingDate: bcDate(r.Posting_Date),
      entryType: opt(r.Entry_Type),
      documentType: opt(r.Document_Type),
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
    // Off until a purchase line web service is published in BC and named here; Sync all skips it.
    serviceEnv: 'BC_SVC_PURCHASES',
    service: process.env.BC_SVC_PURCHASES || null,
    filter: "Document_Type eq 'Order' and Outstanding_Quantity gt 0",
    key: ['company', 'documentNo', 'lineNo'],
    map: r => ({
      company: r._company || 'DEMO',
      documentNo: r.Document_No,
      lineNo: Number(r.Line_No),
      itemNo: r.No,
      location: r.Location_Code,
      outstandingQty: Number(r.Outstanding_Quantity) || 0,
      expectedReceiptDate: bcDate(r.Expected_Receipt_Date),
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
  // ---- JARC Fabric, key "S&OP2" (FABRIC_SOP2_API_KEY): issuance, purchasing, sales orders, customer ledger ----
  // Rows without a natural unique key use the API's row id (rowId).
  {
    id: 'fabric_issuance',
    source: 'fabric2',
    label: 'Issuance Slips',
    description: 'Stock issued without a sale (FOC, demo, replacement, QA...): RR Issuance Slip',
    collection: 'fabric_issuance',
    mode: 'snapshot',
    fabric: { dataset: 'issuance' }, // full history (about 5,600 real rows)
    key: ['rowId'],
    map: r => (!r.ITEM_ID || r.ITEM_ID === '0' ? null : {
      rowId: r._rowId,
      company: r.COMPANY,
      slipNo: r['ISSUANCE_SLIP_#_/_AR_#'] != null ? String(r['ISSUANCE_SLIP_#_/_AR_#']) : null,
      reference: r['PRF_#_/_SI_#_/_RMR_#_Reference'] || null,
      issueDate: r.DATE_OF_ISSUANCE_SLIP ? String(r.DATE_OF_ISSUANCE_SLIP).slice(0, 10) : null,
      itemNo: r.ITEM_ID,
      description: r.ITEM_DESCRIPTION,
      warehouse: r.WAREHOUSE_FROM || null,
      quantity: Number(r.QUANTITY) || 0,
      uom: r.UNIT_OF_MEASURE,
      lotNo: r['SERIAL/LOT'] || null,
      expiry: r.EXPIRY ? String(r.EXPIRY).slice(0, 10) : null,
      customerNo: r.Customer_ID || null,
      customerName: r.ACCOUNT_NAME || null,
      reason: r.REASON__BC_ || null,
      division: r.DIVISION || null,
    }),
  },
  {
    id: 'fabric_purchase_orders',
    source: 'fabric2',
    label: 'Purchase Orders',
    description: 'PO lines: order and expected receipt dates, ordered and received qty (In-Transit, lead time)',
    collection: 'fabric_purchase_orders',
    mode: 'snapshot',
    fabric: {
      dataset: 'purchaseOrders', // full history (about 21,000 lines)
      fields: ['Company', 'Document_No', 'Line_No', 'Type', 'No_line', 'Description', 'Status', 'Cancelled', 'Order_Date',
        'Posting_Date', 'Expected_Receipt_Date_line', 'Requested_Receipt_Date_line', 'Planned_Receipt_Date', 'Quantity',
        'Quantity_Received', 'Quantity_Invoiced', 'Unit_of_Measure_Code', 'Location_Code_line', 'Buy_from_Vendor_No',
        'Buy_from_Vendor_Name', 'Receiving_No', 'Lead_Time_Calculation_line', 'Currency_Code', 'Direct_Unit_Cost', 'Line_Amount'],
    },
    key: ['company', 'documentNo', 'lineNo'],
    map: r => {
      const d = v => (v ? String(v).slice(0, 10) : null);
      const qty = Number(r.Quantity) || 0, received = Number(r.Quantity_Received) || 0;
      return {
        company: r.Company, documentNo: r.Document_No, lineNo: Number(r.Line_No), type: r.Type,
        itemNo: r.No_line, description: r.Description, status: r.Status, cancelled: r.Cancelled === true,
        orderDate: d(r.Order_Date), postingDate: d(r.Posting_Date), expectedReceiptDate: d(r.Expected_Receipt_Date_line),
        requestedReceiptDate: d(r.Requested_Receipt_Date_line), plannedReceiptDate: d(r.Planned_Receipt_Date),
        quantity: qty, quantityReceived: received, quantityInvoiced: Number(r.Quantity_Invoiced) || 0,
        outstandingQty: Math.max(0, qty - received), uom: r.Unit_of_Measure_Code, location: r.Location_Code_line || null,
        vendorNo: r.Buy_from_Vendor_No, vendorName: r.Buy_from_Vendor_Name, receivingNo: r.Receiving_No || null,
        leadTimeCalc: r.Lead_Time_Calculation_line || null, currency: r.Currency_Code || null,
        unitCost: Number(r.Direct_Unit_Cost) || 0, lineAmount: Number(r.Line_Amount) || 0,
      };
    },
  },
  {
    id: 'fabric_receiving',
    source: 'fabric2',
    label: 'Receiving Reports',
    description: 'Warehouse receipts: receipt date, PO reference, warehouse (lead time)',
    collection: 'fabric_receiving',
    mode: 'snapshot',
    fabric: { dataset: 'receivingReport' }, // full history (about 6,300 rows)
    key: ['company', 'receiptNo'],
    map: r => ({
      company: r.Company, receiptNo: r.No, poNo: r.Reference_Document_No || null, whseReceiptNo: r.Whse_Receipt_No || null,
      status: r.Document_Status || null, postingDate: r.Posting_Date ? String(r.Posting_Date).slice(0, 10) : null,
      vendorName: r.Buy_from_Vendor_Name || null, location: r.Location_Code || null,
    }),
  },
  {
    id: 'fabric_sales_orders',
    source: 'fabric2',
    label: 'Sales Orders',
    description: 'Sales order lines with outstanding qty (unserved demand)',
    collection: 'fabric_sales_orders',
    mode: 'incremental',
    cursorField: 'orderDate',
    fabric: {
      dataset: 'salesOrders', dated: true, overlapDays: 35,
      filters: { itemLines: 'true' }, // only lines with an item: ~98% of rows are order headers
      lookbackMonths: Number(process.env.FABRIC_SO_LOOKBACK_MONTHS || 12),
      fields: ['company', 'so_order_id', 'customer_id', 'customer_name', 'so_posting_date', 'so_order_status', 'so_order_item_id',
        'so_order_item_name', 'Location_Code', 'so_order_item_quantity', 'uom_code', 'so_order_item_unit_price',
        'so_order_item_amount', 'Outstanding_Quantity', 'so_payment_terms'],
    },
    key: ['rowId'],
    map: r => (!r.so_order_item_id ? null : {
      rowId: r._rowId, company: r.company, orderNo: r.so_order_id, customerNo: r.customer_id, customerName: r.customer_name,
      orderDate: r.so_posting_date ? String(r.so_posting_date).slice(0, 10) : null, status: r.so_order_status,
      itemNo: r.so_order_item_id, itemName: r.so_order_item_name, location: r.Location_Code || null,
      quantity: Number(r.so_order_item_quantity) || 0, uom: r.uom_code, unitPrice: Number(r.so_order_item_unit_price) || 0,
      amount: Number(r.so_order_item_amount) || 0, outstandingQty: Number(r.Outstanding_Quantity) || 0,
      paymentTerms: r.so_payment_terms || null,
    }),
  },
  {
    id: 'fabric_customer_ledger',
    source: 'fabric2',
    label: 'Customer Ledger',
    description: 'Customer invoices, payments and credit memos (amounts, due dates)',
    collection: 'fabric_customer_ledger',
    mode: 'incremental',
    cursorField: 'postingDate',
    fabric: {
      dataset: 'customerLedger', dated: true, overlapDays: 35,
      lookbackMonths: Number(process.env.FABRIC_CL_LOOKBACK_MONTHS || 12),
      fields: ['Company', 'Entry_No', 'Posting_Date', 'Entry_Type', 'Document_Type', 'Document_No', 'Customer_No', 'Posting_Group',
        'Currency_Code', 'Amount', 'Amount_LCY', 'Initial_Entry_Due_Date', 'Unapplied'],
    },
    key: ['rowId'],
    map: r => ({
      rowId: r._rowId, company: r.Company, entryNo: r.Entry_No ?? null,
      postingDate: r.Posting_Date ? String(r.Posting_Date).slice(0, 10) : null, entryType: r.Entry_Type || null,
      documentType: r.Document_Type || null, documentNo: r.Document_No || null, customerNo: r.Customer_No || null,
      postingGroup: r.Posting_Group || null, currency: r.Currency_Code || null, amount: Number(r.Amount) || 0,
      amountLcy: Number(r.Amount_LCY) || 0, dueDate: r.Initial_Entry_Due_Date ? String(r.Initial_Entry_Due_Date).slice(0, 10) : null,
      unapplied: r.Unapplied === true,
    }),
  },
];
