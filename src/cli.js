#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const bl3 = require('./bl3');

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function asInvoices(data) { return Array.isArray(data) ? data : (data.invoices || [data]); }
function flag(args, name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

const HELP = `BL-3 — self-hosted invoicing, integer-cent maths, zero dependencies.

Usage:
  bl3 demo                          Print a worked example invoice + report
  bl3 validate <file.json>          Validate an invoice or a ledger (array)
  bl3 calc <invoice.json>           Totals, balance, status for one invoice
  bl3 report <ledger.json>          Totals, aging, clients, months (per currency)
  bl3 html <invoice.json> [out]     Printable HTML invoice
  bl3 markdown <invoice.json>       Markdown invoice
  bl3 remind <invoice.json>         Reminder draft (never sends)
  bl3 next <ledger.json> [--prefix INV] [--year 2026]
  bl3 recurring --start 2026-01-31 --frequency monthly --count 6
  bl3 csv <ledger.json>             Ledger as CSV
  bl3 import-csv <file.csv>         Line-item CSV to invoice JSON
  bl3 serve [--port 4183]           Local web studio on 127.0.0.1
  bl3 mcp                           MCP stdio server for AI agents
`;

function demoInvoice() {
  return readJson(path.join(__dirname, '..', 'examples', 'invoice.json'));
}

function main(argv) {
  const [command, arg] = argv;
  const today = flag(argv, 'today', undefined);
  switch (command) {
    case 'demo': {
      const inv = demoInvoice();
      console.log(bl3.invoiceMarkdown(inv, { today }));
      const ledger = readJson(path.join(__dirname, '..', 'examples', 'ledger.json'));
      console.log(JSON.stringify(bl3.ledgerReport(ledger, { today }), null, 2));
      return 0;
    }
    case 'validate': {
      const data = readJson(arg);
      const result = Array.isArray(data) || data.invoices
        ? bl3.validateLedger(asInvoices(data), { today })
        : bl3.validateInvoice(data, { today });
      console.log(JSON.stringify({ ok: result.ok, errors: result.errors, warnings: result.warnings }, null, 2));
      return result.ok ? 0 : 1;
    }
    case 'calc': console.log(JSON.stringify(bl3.calculateInvoice(readJson(arg), { today }), null, 2)); return 0;
    case 'report': console.log(JSON.stringify(bl3.ledgerReport(asInvoices(readJson(arg)), { today }), null, 2)); return 0;
    case 'html': {
      const html = bl3.invoiceHtml(readJson(arg), { today });
      if (argv[2] && !argv[2].startsWith('--')) { fs.writeFileSync(argv[2], html); console.log(`Wrote ${argv[2]}`); }
      else process.stdout.write(html);
      return 0;
    }
    case 'markdown': process.stdout.write(bl3.invoiceMarkdown(readJson(arg), { today })); return 0;
    case 'remind': {
      const draft = bl3.reminderDraft(readJson(arg), { today, tone: flag(argv, 'tone', undefined) });
      console.log(`Subject: ${draft.subject}\n\n${draft.body}`);
      return 0;
    }
    case 'next': {
      const numbers = asInvoices(readJson(arg)).map((i) => i.number);
      console.log(bl3.nextNumber(numbers, {
        prefix: flag(argv, 'prefix', 'INV'),
        year: Number(flag(argv, 'year', new Date().getFullYear())),
      }));
      return 0;
    }
    case 'recurring': {
      const dates = bl3.recurringSchedule({
        startDate: flag(argv, 'start'), frequency: flag(argv, 'frequency', 'monthly'),
        count: Number(flag(argv, 'count', 12)), endDate: flag(argv, 'end', null),
      });
      console.log(dates.join('\n'));
      return 0;
    }
    case 'csv': process.stdout.write(bl3.ledgerCsv(asInvoices(readJson(arg)), { today })); return 0;
    case 'import-csv':
      console.log(JSON.stringify(bl3.invoicesFromCsv(fs.readFileSync(arg, 'utf8')), null, 2));
      return 0;
    case 'serve': {
      const port = Number(flag(argv, 'port', 4183));
      require('./server').startServer(port);
      console.log(`BL-3 studio: http://127.0.0.1:${port}/  (local only, Ctrl+C to stop)`);
      return 0;
    }
    case 'mcp': require('./mcp').start(); return 0;
    case undefined: case 'help': case '--help': case '-h': console.log(HELP); return 0;
    default: console.error(`Unknown command: ${command}\n\n${HELP}`); return 2;
  }
}

if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (e) { console.error(`Error: ${e.message}`); process.exitCode = 1; }
}
module.exports = { main };
