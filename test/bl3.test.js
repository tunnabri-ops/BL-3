'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const bl3 = require('../src/bl3');
const { handle } = require('../src/mcp');
const { ROUTES } = require('../src/server');

const TODAY = '2026-12-17';
const invoice = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples', 'invoice.json'), 'utf8'));
const ledger = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples', 'ledger.json'), 'utf8'));

test('toMinor parses grouped, symbol and fractional amounts', () => {
  assert.equal(bl3.toMinor('1,234.56'), 123456);
  assert.equal(bl3.toMinor('$42'), 4200);
  assert.equal(bl3.toMinor(42.5), 4250);
  assert.equal(bl3.toMinor('0.005'), 1); // half-up
  assert.equal(bl3.toMinor('-10.00'), -1000);
  assert.throws(() => bl3.toMinor('abc'));
});

test('zero-decimal currencies keep whole units', () => {
  assert.equal(bl3.toMinor('1500', 'JPY'), 1500);
  assert.equal(bl3.formatMoney(1500, 'JPY'), '¥1,500');
  assert.equal(bl3.formatMoney(123456, 'USD'), '$1,234.56');
  assert.equal(bl3.formatMoney(-500, 'BDT'), '-৳5.00');
});

test('line maths: fractional quantity, item discount, per-item tax', () => {
  const c = bl3.calculateInvoice({
    number: 'T1', currency: 'USD', items: [
      { description: 'Hours', quantity: 2.5, unitPrice: 80, taxRate: 10, discountPercent: 10 },
    ],
  }, { today: TODAY });
  assert.equal(c.lines[0].grossMinor, 20000);
  assert.equal(c.lines[0].netMinor, 18000);
  assert.equal(c.lines[0].taxMinor, 1800);
  assert.equal(c.totalMinor, 19800);
});

test('invoice discount scales the tax down with it', () => {
  const c = bl3.calculateInvoice(invoice, { today: TODAY });
  // subtotal 1200 + 180 = 1380; 5% discount = 69; tax 138 * 0.95 = 131.10
  assert.equal(c.subtotalMinor, 138000);
  assert.equal(c.discountMinor, 6900);
  assert.equal(c.taxMinor, 13110);
  assert.equal(c.totalMinor, 138000 - 6900 + 13110);
  assert.equal(c.paidMinor, 50000);
  assert.equal(c.balanceMinor, c.totalMinor - 50000);
});

test('due date derives from payment terms and status from balance', () => {
  const c = bl3.calculateInvoice(invoice, { today: '2026-12-10' });
  assert.equal(c.dueDate, '2026-12-15');
  assert.equal(c.status, 'partial');
  const late = bl3.calculateInvoice(invoice, { today: TODAY });
  assert.equal(late.status, 'overdue');
  assert.equal(late.daysOverdue, 2);
});

test('paid, draft and void statuses win in the right order', () => {
  const base = { number: 'T2', items: [{ description: 'x', quantity: 1, unitPrice: 10 }], dueDate: '2026-01-01' };
  assert.equal(bl3.calculateInvoice({ ...base, payments: [{ amount: 10 }] }, { today: TODAY }).status, 'paid');
  assert.equal(bl3.calculateInvoice({ ...base, status: 'draft' }, { today: TODAY }).status, 'draft');
  assert.equal(bl3.calculateInvoice({ ...base, status: 'void' }, { today: TODAY }).status, 'void');
  assert.equal(bl3.calculateInvoice(base, { today: TODAY }).status, 'overdue');
});

test('late fee accrues per month and respects the cap', () => {
  const inv = {
    number: 'T3', dueDate: '2026-10-17', items: [{ description: 'x', quantity: 1, unitPrice: 1000 }],
    lateFee: { percentPerMonth: 10, cap: 150 },
  };
  const c = bl3.calculateInvoice(inv, { today: TODAY }); // 61 days ≈ 2.03 months → capped
  assert.equal(c.lateFeeMinor, 15000);
  assert.equal(c.amountDueMinor, 115000);
});

test('validation catches structural problems and overpayment', () => {
  const bad = bl3.validateInvoice({ items: [] }, { today: TODAY });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.includes('number')));
  const over = bl3.validateInvoice({
    number: 'T4', client: { name: 'C' }, seller: { name: 'S' }, dueDate: '2027-01-01',
    items: [{ description: 'x', quantity: 1, unitPrice: 10 }], payments: [{ amount: 25 }],
  }, { today: TODAY });
  assert.ok(over.warnings.some((w) => w.includes('exceed')));
});

test('ledger validation flags duplicate numbers per currency', () => {
  const dup = { number: 'INV-1', client: { name: 'C' }, seller: { name: 'S' }, dueDate: '2027-01-01', items: [{ description: 'x', quantity: 1, unitPrice: 1 }] };
  const v = bl3.validateLedger([dup, { ...dup }, { ...dup, currency: 'EUR' }], { today: TODAY });
  assert.equal(v.ok, false);
  assert.equal(v.errors.filter((e) => e.includes('Duplicate')).length, 1);
  assert.ok(v.warnings.some((w) => w.includes('mixes currencies')));
});

test('nextNumber continues a series and ignores other years', () => {
  assert.equal(bl3.nextNumber(['INV-2026-0007', 'INV-2025-0099', 'junk'], { prefix: 'INV', year: 2026 }), 'INV-2026-0008');
  assert.equal(bl3.nextNumber([], { prefix: 'BDT', year: 2027 }), 'BDT-2027-0001');
});

test('recurring monthly clamps month-end and honours endDate', () => {
  assert.deepEqual(
    bl3.recurringSchedule({ startDate: '2026-01-31', frequency: 'monthly', count: 4 }),
    ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'],
  );
  assert.deepEqual(
    bl3.recurringSchedule({ startDate: '2026-12-01', frequency: 'weekly', count: 10, endDate: '2026-12-20' }),
    ['2026-12-01', '2026-12-08', '2026-12-15'],
  );
  assert.throws(() => bl3.recurringSchedule({ startDate: '2026-12-01', frequency: 'daily' }));
});

test('report keeps currencies separate and buckets aging', () => {
  const report = bl3.ledgerReport(ledger, { today: TODAY });
  assert.equal(report.counts.total, 5);
  assert.equal(report.counts.draft, 1);
  assert.equal(report.counts.paid, 1);
  assert.ok(report.byCurrency.USD);
  assert.ok(report.byCurrency.BDT);
  assert.equal(report.byCurrency.BDT.outstandingMinor, 2500000);
  assert.ok(report.aging.USD['1-30'] > 0); // Blue Bakery, due 2026-12-04
  assert.equal(report.byClient[0].client, 'Dhaka Books');
  assert.ok(report.byMonth.some((m) => m.month === '2026-11'));
});

test('collection rate is collected over invoiced', () => {
  const report = bl3.ledgerReport([
    { number: 'A', client: { name: 'C' }, items: [{ description: 'x', quantity: 1, unitPrice: 200 }], payments: [{ amount: 50 }] },
  ], { today: TODAY });
  assert.equal(report.byCurrency.USD.collectionRate, 25);
});

test('reminder tone follows days overdue and never claims to send', () => {
  const inv = { number: 'INV-9', client: { name: 'Acme' }, dueDate: '2026-11-01', items: [{ description: 'x', quantity: 1, unitPrice: 100 }] };
  const draft = bl3.reminderDraft(inv, { today: TODAY });
  assert.equal(draft.tone, 'final');
  assert.match(draft.subject, /Final notice/);
  assert.match(draft.body, /Acme/);
  const polite = bl3.reminderDraft({ ...inv, dueDate: '2026-12-20' }, { today: TODAY });
  assert.equal(polite.tone, 'polite');
});

test('markdown and HTML exports escape user text', () => {
  const evil = { ...invoice, client: { name: '<script>alert(1)</script>' } };
  const html = bl3.invoiceHtml(evil, { today: TODAY });
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  const md = bl3.invoiceMarkdown(invoice, { today: TODAY });
  assert.match(md, /# Invoice INV-2026-0008/);
  assert.match(md, /Balance due/);
});

test('CSV export and import round-trip line items', () => {
  const csv = bl3.ledgerCsv(ledger, { today: TODAY });
  assert.match(csv, /^number,client,currency/);
  assert.match(csv, /INV-2026-0006,Acme Retail,USD/);
  const imported = bl3.invoicesFromCsv(
    'number,client,currency,issueDate,dueDate,description,quantity,unitPrice,taxRate\n'
    + 'INV-1,"Acme, Inc",USD,2026-12-01,2026-12-15,"Design, phase 1",2,100,10\n'
    + 'INV-1,"Acme, Inc",USD,2026-12-01,2026-12-15,Hosting,1,50,10\n',
  );
  assert.equal(imported.length, 1);
  assert.equal(imported[0].client.name, 'Acme, Inc');
  assert.equal(imported[0].items.length, 2);
  assert.equal(bl3.calculateInvoice(imported[0], { today: TODAY }).totalMinor, 27500);
});

test('date helpers reject impossible dates', () => {
  assert.equal(bl3.parseDate('2026-02-30'), null);
  assert.equal(bl3.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(bl3.daysBetween('2026-12-01', '2026-12-17'), 16);
});

test('server routes calculate, report and export', () => {
  const calc = ROUTES['POST /api/calc']({ invoice, today: TODAY });
  assert.equal(calc.calculation.status, 'overdue');
  const report = ROUTES['POST /api/report']({ invoices: ledger, today: TODAY });
  assert.equal(report.counts.total, 5);
  assert.match(ROUTES['POST /api/export']({ invoice, format: 'markdown', today: TODAY }).text, /Invoice/);
  assert.throws(() => ROUTES['POST /api/export']({ invoice, format: 'pdf' }));
});

test('MCP lists six tools and answers calls', () => {
  const list = handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(list.result.tools.length, 6);
  const call = handle({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'next_invoice_number', arguments: { existing: ['INV-2026-0008'], prefix: 'INV', year: 2026 } },
  });
  assert.match(call.result.content[0].text, /INV-2026-0009/);
  const init = handle({ jsonrpc: '2.0', id: 3, method: 'initialize' });
  assert.equal(init.result.serverInfo.name, 'bl-3');
});
