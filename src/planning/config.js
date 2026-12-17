// Purchase Plan settings. Every value can be overridden with an env var, so real BC codes
// can be set on Render without a code change. Items marked ASSUMPTION are not yet confirmed.
const env = process.env;
const list = (v, dflt) => (v ? v.split(',').map(s => s.trim()).filter(Boolean) : dflt);
const json = (v, dflt) => { try { return v ? JSON.parse(v) : dflt; } catch { throw new Error('Invalid JSON in purchase plan env var'); } };
const mockMode = String(env.MOCK_MODE || '').toLowerCase() === 'true';

module.exports = {
  // Where stock and sales come from: 'fabric' (JARC Fabric API, the default once FABRIC_API_KEY is set)
  // or 'bc' (Business Central OData; also the demo data). Override with PLAN_DATA_SOURCE.
  dataSource: env.PLAN_DATA_SOURCE || (env.FABRIC_API_KEY && !mockMode ? 'fabric' : 'bc'),

  // Warehouses summed into Near Ex / Good Stock / Total Inventory (BC location code → column name).
  // Any location not listed in this file (Demo, Service, Swap, In Transit, Paranaque Warehouse 2, ...)
  // is left out of the report, as in the Power BI version.
  warehouses: json(env.PLAN_WAREHOUSES, [
    { code: 'PQE', name: 'Parañaque' },
    { code: 'CDO', name: 'CDO' },
    { code: 'CEB', name: 'Cebu' },
    { code: 'DVO', name: 'Davao' },
  ]),
  // Added only to the "Main Warehouse, Alloc and Bidding" total.
  allocationLocations: list(env.PLAN_ALLOCATION_LOCATIONS, []),
  biddingLocations: list(env.PLAN_BIDDING_LOCATIONS, []),
  // ASSUMPTION: TieUp In / Out = stock at these BC locations. Empty = 0 (as in the export).
  tieUpInLocations: list(env.PLAN_TIEUP_IN_LOCATIONS, []),
  tieUpOutLocations: list(env.PLAN_TIEUP_OUT_LOCATIONS, []),

  // Report filter on the product master's category (regular_special in Power BI).
  categories: list(env.PLAN_CATEGORIES, ['ROUTINE BASED', 'ROUTINE']),

  // Report filter on the monday group, like Power BI: only these groups of the Product Database board.
  // (Checked Dec 17 2026: ACTIVE + FOR VALIDATION reproduces the export's 265 products.) Empty = all groups.
  mondayGroups: list(env.PLAN_MONDAY_GROUPS, ['ACTIVE', 'FOR VALIDATION']),

  // ASSUMPTION (suggested rule, accepted Dec 15 2026): a lot is Near Ex when it expires within this many months.
  nearExMonths: Number(env.PLAN_NEAR_EX_MONTHS || 6),

  // ASSUMPTION: how BC ledger entries split into Regular / Bidding / Issuance Slip.
  //   Issuance Slip = entry types below (negative adjustments)
  //   Bidding       = sales to the customer numbers below
  //   Regular       = all other sales
  issuanceEntryTypes: list(env.PLAN_ISSUANCE_ENTRY_TYPES, ['Negative Adjmt.']),
  salesEntryTypes: list(env.PLAN_SALES_ENTRY_TYPES, ['Sale']),
  biddingCustomers: list(env.PLAN_BIDDING_CUSTOMERS, mockMode ? ['C-BID-001'] : []),

  // Run rate window: months averaged (last N complete months; the previous N for Prev RR).
  rrMonths: 3,
  timeZoneOffsetHours: 8, // Asia/Manila
};
