const express = require('express');
const ExcelJS = require('exceljs');
const { get } = require('../db');
const plan = require('../planning/purchasePlan');

const router = express.Router();
const TEAL = 'FF069494';

// GET /api/purchase-plan → { months, columns, assumptions, rows } (the screen filters on the client)
router.get('/', async (req, res, next) => {
  try { res.json(await plan.build(get())); } catch (e) { next(e); }
});

// GET /api/purchase-plan/export.xlsx?bu=&division=&supplier=&category=&q=&orderOnly=1 (repeat a filter for several values)
router.get('/export.xlsx', async (req, res, next) => {
  try {
    const data = await plan.build(get());
    const rows = plan.applyFilters(data.rows, req.query);
    const cols = data.columns;

    const wb = new ExcelJS.Workbook();
    wb.creator = 'S&OP Planner';
    const ws = wb.addWorksheet('Purchase Plan', { views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }] });
    ws.columns = cols.map(c => ({
      header: c.label, key: c.key,
      width: c.key === 'productName' ? 48 : c.key === 'supplier' || c.key === 'division' ? 30 : Math.max(12, c.label.length + 3),
      style: c.type === 'qty' ? { numFmt: '#,##0' } : c.type === 'dec' ? { numFmt: '#,##0.00' } : {},
    }));
    rows.forEach(r => ws.addRow(r));
    const head = ws.getRow(1);
    head.height = 30;
    head.eachCell(cell => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TEAL } };
      cell.font = { name: 'Inter', bold: true, color: { argb: 'FFFFFFFF' } };
      cell.alignment = { vertical: 'middle', wrapText: true };
    });
    for (let i = 2; i <= rows.length + 1; i++) if (i % 2 === 1) ws.getRow(i).eachCell({ includeEmpty: true }, c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE3F4F4' } }; });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };

    const info = wb.addWorksheet('Notes');
    info.columns = [{ width: 26 }, { width: 120 }];
    const m = data.months;
    const filt = ['bu', 'division', 'supplier', 'category', 'q', 'orderOnly'].filter(k => req.query[k]).map(k => `${k}: ${[].concat(req.query[k]).join(' | ')}`).join('; ') || 'none';
    [['Generated', new Date().toISOString()], ['Last data sync', data.lastSyncAt ? new Date(data.lastSyncAt).toISOString() : 'never'],
      ['RR months', m.current.join(', ')], ['Prev RR months', m.previous.join(', ')], ['Filters', filt], ['Rows', rows.length], [],
      ['Assumptions'], ...data.assumptions.map(a => [a.confirmed ? 'Confirmed' : 'ASSUMPTION', a.text])]
      .forEach(r => info.addRow(r));
    info.getRow(8).font = { bold: true };

    const stamp = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition', `attachment; filename="Purchase Plan ${stamp}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (e) { next(e); }
});

module.exports = router;
