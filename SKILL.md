---
name: bl-3
description: Self-hosted invoicing with integer-cent maths — calculate, validate and report on invoices and ledgers, schedule recurring invoices, and draft payment reminders. Use when a user asks to create, check, total, chase or report on invoices without a SaaS billing tool.
---

# BL-3 invoicing

BL-3 is a zero-dependency Node.js invoicing toolkit. Money is carried
as integer minor units; totals always equal the sum of printed lines.

## When to use

- Drafting or checking an invoice: line items, tax, discounts, balance.
- Answering "who owes what, and how late is it?" from a ledger file.
- Scheduling recurring invoices or picking the next invoice number.
- Drafting a payment reminder in the right tone.

## How to use

Prefer the MCP tools (`calculate_invoice`, `validate_invoice`,
`ledger_report`, `next_invoice_number`, `recurring_schedule`,
`draft_reminder`) or the CLI:

```sh
node src/cli.js calc invoice.json
node src/cli.js report ledger.json
node src/cli.js remind invoice.json
node src/cli.js recurring --start 2026-01-31 --frequency monthly --count 6
```

An invoice is JSON: `number`, `currency`, `issueDate`, `dueDate` or
`paymentTermsDays`, `seller`, `client`, `items`
(`description`, `quantity`, `unitPrice`, `taxRate`, `discountPercent`),
optional `discountPercent`/`discountAmount`, `shipping`, `payments`,
and `lateFee`. A ledger is an array of invoices. Money inputs are
major units; outputs include minor units and formatted strings.
Pin `--today YYYY-MM-DD` when the user asks about a specific date.

## Rules

- Never invent figures: missing due dates, tax rates or payments stay
  missing — report the validation warning instead.
- Never convert currencies; report each currency separately.
- Reminders are drafts. Never claim one was sent.
- This is invoicing maths, not tax advice or double-entry accounting;
  say so when the user asks about filing or compliance.
