# BL-3

Self-hosted invoicing for freelancers and small studios — without a
subscription, a database, or a float anywhere near your money.

Every amount is carried as integer minor units (cents) internally.
Quantities may be fractional (2.5 hours); each line is rounded half-up
to the nearest cent exactly once, then summed as integers, so the
total always equals the sum of the printed lines.

Inspired by [wesbos/freshbos](https://github.com/wesbos/freshbos) —
an original implementation, written from scratch. No code, name, or
assets were copied.

## What it does

- **Invoice maths** — per-item quantity, unit price, discount % and tax
  rate; invoice-level discount (% or fixed, with tax scaled down to
  match), shipping, partial payments, balance due.
- **Derived status** — `draft`, `sent`, `partial`, `paid`, `overdue`,
  `void`, computed from payments and the due date (explicit, or
  `issueDate + paymentTermsDays`). Days overdue included.
- **Late fees** — percent per month plus an optional fixed fee, with a
  cap. Nothing accrues before the due date.
- **Validation** — missing number/client/items, impossible dates, tax
  or discount outside 0–100, overpayment, payment dated before issue,
  duplicate numbers in a ledger. Score 0–100 with plain-language
  errors and warnings.
- **Ledger reports** — invoiced / collected / outstanding / overdue /
  tax and collection rate, aging buckets (current, 1–30, 31–60,
  61–90, 90+), per-client and per-month totals. Currencies are kept
  separate and **never converted**.
- **Recurring schedules** — weekly, biweekly, monthly, quarterly,
  yearly issue dates. Month-end clamps: Jan 31 monthly → Feb 28 → Mar 31.
- **Numbering** — next number in a `PREFIX-YEAR-####` series.
- **Exports** — printable standalone HTML invoice, Markdown, ledger
  CSV, and line-item CSV import (quoted fields supported).
- **Reminder drafts** — polite / firm / final, chosen from days
  overdue. Drafts only: BL-3 never sends email.
- **Local web studio** — paste a ledger or one invoice, see totals,
  aging and clients, download a printable invoice. Binds `127.0.0.1`
  only; no data leaves the machine.
- **MCP server** — six tools so a coding agent can calculate, validate,
  report, schedule and draft reminders over stdio.
- **Agent skill** — `SKILL.md` teaches an AI agent the invoice format
  and the honest limits below.

Zero dependencies. Node.js 18+.

## Quick start

```sh
git clone https://github.com/tunnabri-ops/BL-3.git
cd BL-3
npm test          # run the test suite
npm run demo      # worked example invoice + ledger report
npm start         # web studio at http://127.0.0.1:4183/
```

## CLI

```sh
node src/cli.js validate examples/ledger.json
node src/cli.js calc examples/invoice.json
node src/cli.js report examples/ledger.json
node src/cli.js html examples/invoice.json invoice.html
node src/cli.js markdown examples/invoice.json
node src/cli.js remind examples/invoice.json
node src/cli.js next examples/ledger.json --prefix INV --year 2026
node src/cli.js recurring --start 2026-01-31 --frequency monthly --count 6
node src/cli.js csv examples/ledger.json
node src/cli.js import-csv items.csv
node src/cli.js serve --port 4183
node src/cli.js mcp
```

Add `--today YYYY-MM-DD` to any command to pin "today" (useful for
tests and month-end reports).

## Invoice format

```json
{
  "number": "INV-2026-0008",
  "currency": "USD",
  "issueDate": "2026-12-01",
  "paymentTermsDays": 14,
  "seller": { "name": "Northwind Studio", "email": "billing@example.com" },
  "client": { "name": "Acme Retail" },
  "items": [
    { "description": "Website design", "quantity": 1, "unitPrice": 1200, "taxRate": 10 },
    { "description": "Support hours", "quantity": 2.5, "unitPrice": 80, "taxRate": 10, "discountPercent": 10 }
  ],
  "discountPercent": 5,
  "payments": [{ "date": "2026-12-05", "amount": 500, "method": "bank transfer" }],
  "lateFee": { "percentPerMonth": 1.5, "cap": 100 },
  "notes": "Thank you for your business.",
  "terms": "Payment by bank transfer. Please quote the invoice number."
}
```

Money inputs are major units (`1200`, `"1,234.56"`, `"$42"` all parse).
Outputs give both integer minor units and formatted strings.
A ledger is simply a JSON array of invoices — keep it in git, back it
up however you like. See `examples/ledger.json`.

## MCP

```json
{
  "mcpServers": {
    "bl-3": { "command": "node", "args": ["/path/to/BL-3/src/cli.js", "mcp"] }
  }
}
```

Tools: `calculate_invoice`, `validate_invoice`, `ledger_report`,
`next_invoice_number`, `recurring_schedule`, `draft_reminder`.

## Honest limits

- This is invoicing maths and reporting, not accounting software: no
  double-entry ledger, no bank feeds, no payment processing, no
  expense tracking, and no tax filing. Check figures with your
  accountant before relying on them for tax.
- No currency conversion, ever — mixed-currency ledgers report each
  currency separately.
- Reminder drafts are text for you to send yourself; nothing is emailed.
- The HTML invoice is print-to-PDF from your browser; there is no
  built-in PDF generator.
- Storage is your JSON file. There is no database, user accounts, or
  multi-user access — the studio is a single-user local tool.
- Tax is a simple percentage per line. Jurisdiction-specific rules
  (reverse charge, withholding, compound tax) are yours to model via
  the rates you enter.

## Tests

```sh
npm test
```

Node's built-in test runner covers money parsing (including
zero-decimal currencies), line/discount/tax maths, status derivation,
late-fee caps, validation, duplicate detection, numbering, recurring
month-end clamping, aging reports, reminder tones, HTML escaping, CSV
round-trips, the HTTP routes, and the MCP protocol handlers.

## License

MIT — see [LICENSE](LICENSE).
