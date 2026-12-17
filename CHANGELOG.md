# Changelog

## 1.0.0 — 2026-12-17

- Integer minor-unit invoice maths: fractional quantities, per-item
  discount and tax, invoice discount with tax scaling, shipping,
  partial payments, capped late fees, derived status and days overdue.
- Validation for single invoices and ledgers, including duplicate
  number detection per currency.
- Ledger reports per currency: collection rate, aging buckets,
  per-client and per-month totals. No currency conversion.
- Recurring issue-date schedules with month-end clamping, and
  PREFIX-YEAR-#### numbering.
- Printable HTML and Markdown invoices, ledger CSV export, line-item
  CSV import, and polite/firm/final reminder drafts (never sent).
- Local web studio on 127.0.0.1, CLI, MCP stdio server (6 tools),
  and an agent SKILL.md. Zero dependencies, Node 18+.
