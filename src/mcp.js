'use strict';
/**
 * BL-3 MCP stdio server (JSON-RPC 2.0, newline-delimited).
 * Lets a coding agent run a small invoicing ledger honestly: calculate,
 * validate, report, schedule recurring invoices and draft reminders.
 * It never sends email and never converts currencies.
 */
const bl3 = require('./bl3');

const TOOLS = [
  {
    name: 'calculate_invoice',
    description: 'Calculate one invoice in integer minor units: line totals, discount, tax, shipping, payments, balance, late fee, derived status (draft/sent/partial/paid/overdue/void) and days overdue.',
    inputSchema: { type: 'object', properties: { invoice: { type: 'object' }, today: { type: 'string' } }, required: ['invoice'] },
    run: (args) => bl3.calculateInvoice(args.invoice || {}, { today: args.today }),
  },
  {
    name: 'validate_invoice',
    description: 'Validate an invoice: missing number/client/items, bad dates, tax or discount outside 0-100, overpayment, payment before issue. Returns ok, score 0-100, errors and warnings.',
    inputSchema: { type: 'object', properties: { invoice: { type: 'object' }, today: { type: 'string' } }, required: ['invoice'] },
    run: (args) => { const v = bl3.validateInvoice(args.invoice || {}, { today: args.today }); return { ok: v.ok, score: v.score, errors: v.errors, warnings: v.warnings }; },
  },
  {
    name: 'ledger_report',
    description: 'Report over a ledger, grouped per currency (never converted): invoiced/collected/outstanding/overdue/tax, collection rate, aging buckets, per-client and per-month totals.',
    inputSchema: { type: 'object', properties: { invoices: { type: 'array', items: { type: 'object' } }, today: { type: 'string' } }, required: ['invoices'] },
    run: (args) => bl3.ledgerReport(args.invoices || [], { today: args.today }),
  },
  {
    name: 'next_invoice_number',
    description: 'Next number in a PREFIX-YEAR-#### series given the existing numbers.',
    inputSchema: { type: 'object', properties: { existing: { type: 'array', items: { type: 'string' } }, prefix: { type: 'string' }, year: { type: 'number' } } },
    run: (args) => ({ next: bl3.nextNumber(args.existing || [], { prefix: args.prefix, year: args.year }) }),
  },
  {
    name: 'recurring_schedule',
    description: 'Issue dates for a recurring invoice (weekly/biweekly/monthly/quarterly/yearly). Month-end clamps, so Jan 31 monthly becomes Feb 28.',
    inputSchema: { type: 'object', properties: { startDate: { type: 'string' }, frequency: { type: 'string' }, count: { type: 'number' }, endDate: { type: 'string' } }, required: ['startDate'] },
    run: (args) => ({ dates: bl3.recurringSchedule(args) }),
  },
  {
    name: 'draft_reminder',
    description: 'Draft a payment reminder (polite/firm/final, chosen from days overdue unless tone is given). Draft only — nothing is sent.',
    inputSchema: { type: 'object', properties: { invoice: { type: 'object' }, today: { type: 'string' }, tone: { type: 'string' } }, required: ['invoice'] },
    run: (args) => bl3.reminderDraft(args.invoice || {}, { today: args.today, tone: args.tone }),
  },
];

function handle(message) {
  const { id, method, params } = message || {};
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, text) => ({ jsonrpc: '2.0', id, error: { code, message: text } });
  if (method === 'initialize') {
    return reply({
      protocolVersion: '2024-11-05', capabilities: { tools: {} },
      serverInfo: { name: 'bl-3', version: '1.0.0' },
    });
  }
  if (method === 'notifications/initialized') return null;
  if (method === 'ping') return reply({});
  if (method === 'tools/list') {
    return reply({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
  }
  if (method === 'tools/call') {
    const tool = TOOLS.find((t) => t.name === (params && params.name));
    if (!tool) return fail(-32602, `Unknown tool: ${params && params.name}`);
    try {
      const result = tool.run((params && params.arguments) || {});
      return reply({ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] });
    } catch (e) {
      return reply({ content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true });
    }
  }
  return fail(-32601, `Method not found: ${method}`);
}

function start() {
  let buffer = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      const response = handle(message);
      if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  });
}

module.exports = { start, handle, TOOLS };
