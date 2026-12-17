'use strict';
/**
 * BL-3 core — self-hosted invoicing maths that never trusts a float.
 *
 * Every amount is carried as integer minor units (cents) internally.
 * Quantities may be fractional (2.5 hours); line totals are rounded
 * half-up to the nearest cent exactly once, then summed as integers,
 * so an invoice total always equals the sum of its printed lines.
 */

const CURRENCIES = {
  USD: { symbol: '$', exponent: 2 }, EUR: { symbol: '€', exponent: 2 },
  GBP: { symbol: '£', exponent: 2 }, BDT: { symbol: '৳', exponent: 2 },
  INR: { symbol: '₹', exponent: 2 }, JPY: { symbol: '¥', exponent: 0 },
  KRW: { symbol: '₩', exponent: 0 }, AUD: { symbol: 'A$', exponent: 2 },
  CAD: { symbol: 'C$', exponent: 2 }, CHF: { symbol: 'CHF ', exponent: 2 },
};
const STATUSES = ['draft', 'sent', 'partial', 'paid', 'overdue', 'void'];

function currencyOf(code) {
  return CURRENCIES[String(code || 'USD').toUpperCase()] || { symbol: `${String(code || 'USD').toUpperCase()} `, exponent: 2 };
}
function roundHalfUp(x) { return Math.sign(x) * Math.round(Math.abs(x) + 1e-9); }

/** Parse "1,234.56", "$42", 42.5 into integer minor units. */
function toMinor(value, currency = 'USD') {
  const { exponent } = currencyOf(currency);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`Amount is not a number: ${value}`);
    return roundHalfUp(value * 10 ** exponent);
  }
  const text = String(value ?? '').trim().replace(/,/g, '').replace(/^[^\d\-+.]+/, '').replace(/[^\d.]+$/, '');
  if (!/^-?\d*(\.\d+)?$/.test(text) || text === '' || text === '-') throw new Error(`Cannot parse amount: ${value}`);
  const neg = text.startsWith('-');
  const [whole, frac = ''] = text.replace('-', '').split('.');
  const padded = (frac + '0'.repeat(exponent + 1)).slice(0, exponent + 1);
  let minor = Number(whole || 0) * 10 ** exponent + Number(padded.slice(0, exponent) || 0);
  if (exponent >= 0 && Number(padded[exponent] || 0) >= 5) minor += 1;
  return neg ? -minor : minor;
}

function fromMinor(minor, currency = 'USD') {
  const { exponent } = currencyOf(currency);
  return minor / 10 ** exponent;
}

function formatMoney(minor, currency = 'USD') {
  const { symbol, exponent } = currencyOf(currency);
  const neg = minor < 0;
  const abs = Math.abs(Math.round(minor));
  const whole = Math.floor(abs / 10 ** exponent);
  const frac = exponent ? `.${String(abs % 10 ** exponent).padStart(exponent, '0')}` : '';
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${symbol}${grouped}${frac}`;
}

/** Accept YYYY-MM-DD only; returns a UTC Date or null. */
function parseDate(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ''));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? d : null;
}
function isoDate(d) { return d.toISOString().slice(0, 10); }
function addDays(text, days) {
  const d = parseDate(text); if (!d) throw new Error(`Bad date: ${text}`);
  d.setUTCDate(d.getUTCDate() + days); return isoDate(d);
}
function daysBetween(a, b) {
  const da = parseDate(a); const db = parseDate(b);
  if (!da || !db) throw new Error(`Bad date: ${!da ? a : b}`);
  return Math.round((db - da) / 86400000);
}
function todayIso(now = new Date()) { return isoDate(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))); }

function escapeHtml(text) {
  return String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * Calculate one invoice.
 * invoice: { number, currency, issueDate, dueDate, seller, client,
 *   items: [{description, quantity, unitPrice, taxRate?, discountPercent?}],
 *   discountPercent?, discountAmount?, shipping?, taxRate? (default per item),
 *   payments: [{date, amount, method?, reference?}], status?, notes?, terms?,
 *   lateFee: {percentPerMonth?, fixed?, cap?} }
 * All money inputs are major units (e.g. 120.50); outputs are minor units
 * plus formatted strings. Nothing is invented: a missing due date stays null.
 */
function calculateInvoice(invoice, options = {}) {
  const inv = invoice || {};
  const currency = String(inv.currency || 'USD').toUpperCase();
  const today = options.today || todayIso();
  const lines = (inv.items || []).map((item, i) => {
    const quantity = Number(item.quantity ?? 1);
    const unitMinor = toMinor(item.unitPrice ?? 0, currency);
    const gross = roundHalfUp(quantity * unitMinor);
    const discountPercent = Number(item.discountPercent ?? 0);
    const discount = roundHalfUp(gross * discountPercent / 100);
    const net = gross - discount;
    const taxRate = Number(item.taxRate ?? inv.taxRate ?? 0);
    const tax = roundHalfUp(net * taxRate / 100);
    return {
      index: i, description: String(item.description || ''), quantity,
      unitMinor, grossMinor: gross, discountPercent, discountMinor: discount,
      netMinor: net, taxRate, taxMinor: tax, totalMinor: net + tax,
    };
  });
  const subtotal = lines.reduce((s, l) => s + l.netMinor, 0);
  const itemTax = lines.reduce((s, l) => s + l.taxMinor, 0);
  const invoiceDiscountPercent = Number(inv.discountPercent ?? 0);
  const percentDiscount = roundHalfUp(subtotal * invoiceDiscountPercent / 100);
  const fixedDiscount = inv.discountAmount != null ? toMinor(inv.discountAmount, currency) : 0;
  const discountMinor = Math.min(subtotal, percentDiscount + fixedDiscount);
  // Tax follows the discount: scale item tax by the surviving share.
  const taxMinor = subtotal > 0 ? roundHalfUp(itemTax * (subtotal - discountMinor) / subtotal) : itemTax;
  const shippingMinor = inv.shipping != null ? toMinor(inv.shipping, currency) : 0;
  const totalMinor = subtotal - discountMinor + taxMinor + shippingMinor;

  const payments = (inv.payments || []).map((p) => ({
    date: p.date || null, amountMinor: toMinor(p.amount ?? 0, currency),
    method: p.method || null, reference: p.reference || null,
  }));
  const paidMinor = payments.reduce((s, p) => s + p.amountMinor, 0);
  const balanceMinor = totalMinor - paidMinor;

  const dueDate = inv.dueDate || (inv.issueDate && inv.paymentTermsDays != null
    ? addDays(inv.issueDate, Number(inv.paymentTermsDays)) : null);
  const daysOverdue = dueDate && balanceMinor > 0 ? Math.max(0, daysBetween(dueDate, today)) : 0;

  let lateFeeMinor = 0;
  if (inv.lateFee && daysOverdue > 0 && balanceMinor > 0) {
    const months = daysOverdue / 30;
    lateFeeMinor = roundHalfUp(balanceMinor * Number(inv.lateFee.percentPerMonth || 0) / 100 * months)
      + (inv.lateFee.fixed != null ? toMinor(inv.lateFee.fixed, currency) : 0);
    if (inv.lateFee.cap != null) lateFeeMinor = Math.min(lateFeeMinor, toMinor(inv.lateFee.cap, currency));
  }

  let status;
  if (inv.status === 'void') status = 'void';
  else if (inv.status === 'draft') status = 'draft';
  else if (totalMinor > 0 && balanceMinor <= 0) status = 'paid';
  else if (daysOverdue > 0) status = 'overdue';
  else if (paidMinor > 0) status = 'partial';
  else status = 'sent';

  return {
    number: inv.number || null, currency, issueDate: inv.issueDate || null, dueDate,
    seller: inv.seller || null, client: inv.client || null,
    lines, subtotalMinor: subtotal, discountMinor, taxMinor, shippingMinor,
    totalMinor, paidMinor, balanceMinor, lateFeeMinor,
    amountDueMinor: balanceMinor + lateFeeMinor,
    payments, status, daysOverdue,
    formatted: {
      subtotal: formatMoney(subtotal, currency), discount: formatMoney(discountMinor, currency),
      tax: formatMoney(taxMinor, currency), shipping: formatMoney(shippingMinor, currency),
      total: formatMoney(totalMinor, currency), paid: formatMoney(paidMinor, currency),
      balance: formatMoney(balanceMinor, currency), lateFee: formatMoney(lateFeeMinor, currency),
      amountDue: formatMoney(balanceMinor + lateFeeMinor, currency),
    },
  };
}

function validateInvoice(invoice, options = {}) {
  const inv = invoice || {};
  const errors = []; const warnings = [];
  if (!inv.number) errors.push('Invoice number is missing.');
  if (!inv.client || !(inv.client.name || typeof inv.client === 'string')) errors.push('Client name is missing.');
  if (!inv.seller || !(inv.seller.name || typeof inv.seller === 'string')) warnings.push('Seller name is missing — the invoice will not say who to pay.');
  if (!Array.isArray(inv.items) || inv.items.length === 0) errors.push('Invoice has no line items.');
  (inv.items || []).forEach((item, i) => {
    if (!item.description) warnings.push(`Item ${i + 1} has no description.`);
    if (!(Number(item.quantity ?? 1) > 0)) errors.push(`Item ${i + 1} quantity must be positive.`);
    try { if (toMinor(item.unitPrice ?? 0, inv.currency) < 0) errors.push(`Item ${i + 1} unit price is negative.`); }
    catch { errors.push(`Item ${i + 1} unit price cannot be parsed: ${item.unitPrice}`); }
    const tax = Number(item.taxRate ?? inv.taxRate ?? 0);
    if (tax < 0 || tax > 100) errors.push(`Item ${i + 1} tax rate ${tax}% is outside 0-100.`);
    const disc = Number(item.discountPercent ?? 0);
    if (disc < 0 || disc > 100) errors.push(`Item ${i + 1} discount ${disc}% is outside 0-100.`);
  });
  if (inv.issueDate && !parseDate(inv.issueDate)) errors.push(`Issue date is not YYYY-MM-DD: ${inv.issueDate}`);
  if (inv.dueDate && !parseDate(inv.dueDate)) errors.push(`Due date is not YYYY-MM-DD: ${inv.dueDate}`);
  if (inv.issueDate && inv.dueDate && parseDate(inv.issueDate) && parseDate(inv.dueDate)
      && daysBetween(inv.issueDate, inv.dueDate) < 0) errors.push('Due date is before the issue date.');
  if (!inv.dueDate && inv.paymentTermsDays == null) warnings.push('No due date and no payment terms — overdue can never be detected.');
  if (inv.status && !STATUSES.includes(inv.status)) errors.push(`Unknown status: ${inv.status} (use ${STATUSES.join(', ')}).`);
  let calc = null;
  try {
    calc = calculateInvoice(inv, options);
    if (calc.totalMinor <= 0 && inv.status !== 'void') warnings.push('Invoice total is zero or negative.');
    if (calc.paidMinor > calc.totalMinor) warnings.push(`Payments exceed the total by ${formatMoney(calc.paidMinor - calc.totalMinor, calc.currency)} — refund or credit note needed.`);
    (inv.payments || []).forEach((p, i) => {
      if (p.date && inv.issueDate && parseDate(p.date) && parseDate(inv.issueDate)
          && daysBetween(inv.issueDate, p.date) < 0) warnings.push(`Payment ${i + 1} is dated before the invoice was issued.`);
    });
  } catch (e) { errors.push(e.message); }
  const score = Math.max(0, 100 - errors.length * 25 - warnings.length * 5);
  return { ok: errors.length === 0, score, errors, warnings, calculation: calc };
}

function validateLedger(invoices, options = {}) {
  const list = Array.isArray(invoices) ? invoices : [];
  const seen = new Map(); const errors = []; const warnings = [];
  const results = list.map((inv) => {
    const key = `${String(inv.currency || 'USD').toUpperCase()}|${inv.number || ''}`;
    if (inv.number && seen.has(key)) errors.push(`Duplicate invoice number ${inv.number} (${inv.currency || 'USD'}).`);
    seen.set(key, true);
    const v = validateInvoice(inv, options);
    v.errors.forEach((e) => errors.push(`${inv.number || '(no number)'}: ${e}`));
    v.warnings.forEach((w) => warnings.push(`${inv.number || '(no number)'}: ${w}`));
    return v;
  });
  const currencies = [...new Set(list.map((i) => String(i.currency || 'USD').toUpperCase()))];
  if (currencies.length > 1) warnings.push(`Ledger mixes currencies (${currencies.join(', ')}); reports keep them separate and never convert.`);
  return { ok: errors.length === 0, errors, warnings, results, currencies };
}

/** Next number in a series: nextNumber(['INV-2026-0007'], {prefix:'INV', year:2026}) -> INV-2026-0008 */
function nextNumber(existing, options = {}) {
  const prefix = options.prefix || 'INV';
  const year = options.year || new Date().getFullYear();
  const pad = options.pad || 4;
  const pattern = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-${year}-(\\d+)$`);
  let max = 0;
  (existing || []).forEach((n) => { const m = pattern.exec(String(n)); if (m) max = Math.max(max, +m[1]); });
  return `${prefix}-${year}-${String(max + 1).padStart(pad, '0')}`;
}

const FREQUENCIES = { weekly: 7, biweekly: 14, monthly: 1, quarterly: 3, yearly: 12 };
function addMonths(text, months) {
  const d = parseDate(text); if (!d) throw new Error(`Bad date: ${text}`);
  const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return isoDate(d);
}
/** Issue dates for a recurring invoice. Month-end clamps (Jan 31 -> Feb 28). */
function recurringSchedule(options = {}) {
  const { startDate, frequency = 'monthly', count = 12, endDate = null } = options;
  if (!parseDate(startDate)) throw new Error(`Bad start date: ${startDate}`);
  if (!(frequency in FREQUENCIES)) throw new Error(`Frequency must be one of ${Object.keys(FREQUENCIES).join(', ')}.`);
  const dates = [];
  for (let i = 0; i < Math.min(count, 520); i++) {
    const date = frequency === 'weekly' || frequency === 'biweekly'
      ? addDays(startDate, FREQUENCIES[frequency] * i)
      : addMonths(startDate, FREQUENCIES[frequency] * i);
    if (endDate && daysBetween(endDate, date) > 0) break;
    dates.push(date);
  }
  return dates;
}

function clientName(inv) { return typeof inv.client === 'string' ? inv.client : (inv.client && inv.client.name) || '(unknown client)'; }

/** Ledger report, grouped per currency. Amounts in minor units. */
function ledgerReport(invoices, options = {}) {
  const today = options.today || todayIso();
  const byCurrency = {};
  const aging = {};
  const byClient = {};
  const byMonth = {};
  let counts = { total: 0, draft: 0, sent: 0, partial: 0, paid: 0, overdue: 0, void: 0 };
  (invoices || []).forEach((inv) => {
    const c = calculateInvoice(inv, { today });
    counts.total += 1; counts[c.status] += 1;
    if (c.status === 'void' || c.status === 'draft') return;
    const cur = byCurrency[c.currency] ||= { currency: c.currency, invoicedMinor: 0, collectedMinor: 0, outstandingMinor: 0, taxMinor: 0, overdueMinor: 0, invoices: 0 };
    cur.invoicedMinor += c.totalMinor; cur.collectedMinor += Math.min(c.paidMinor, c.totalMinor);
    cur.outstandingMinor += Math.max(0, c.balanceMinor); cur.taxMinor += c.taxMinor; cur.invoices += 1;
    if (c.status === 'overdue') cur.overdueMinor += Math.max(0, c.balanceMinor);

    const bucket = c.balanceMinor <= 0 ? null
      : c.daysOverdue === 0 ? 'current' : c.daysOverdue <= 30 ? '1-30'
      : c.daysOverdue <= 60 ? '31-60' : c.daysOverdue <= 90 ? '61-90' : '90+';
    if (bucket) {
      const a = aging[c.currency] ||= { current: 0, '1-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };
      a[bucket] += c.balanceMinor;
    }
    const name = clientName(inv);
    const cl = byClient[`${c.currency}|${name}`] ||= { client: name, currency: c.currency, invoicedMinor: 0, outstandingMinor: 0, invoices: 0, overdue: 0 };
    cl.invoicedMinor += c.totalMinor; cl.outstandingMinor += Math.max(0, c.balanceMinor); cl.invoices += 1;
    if (c.status === 'overdue') cl.overdue += 1;

    if (c.issueDate) {
      const month = c.issueDate.slice(0, 7);
      const mo = byMonth[`${c.currency}|${month}`] ||= { month, currency: c.currency, invoicedMinor: 0, taxMinor: 0, invoices: 0 };
      mo.invoicedMinor += c.totalMinor; mo.taxMinor += c.taxMinor; mo.invoices += 1;
    }
  });
  Object.values(byCurrency).forEach((cur) => {
    cur.collectionRate = cur.invoicedMinor > 0 ? Math.round(cur.collectedMinor / cur.invoicedMinor * 1000) / 10 : null;
    cur.formatted = {
      invoiced: formatMoney(cur.invoicedMinor, cur.currency),
      collected: formatMoney(cur.collectedMinor, cur.currency),
      outstanding: formatMoney(cur.outstandingMinor, cur.currency),
      overdue: formatMoney(cur.overdueMinor, cur.currency),
      tax: formatMoney(cur.taxMinor, cur.currency),
    };
  });
  return {
    today, counts, byCurrency, aging,
    byClient: Object.values(byClient).sort((a, b) => b.outstandingMinor - a.outstandingMinor),
    byMonth: Object.values(byMonth).sort((a, b) => a.month.localeCompare(b.month)),
  };
}

/** Reminder drafts only — BL-3 never sends anything. */
function reminderDraft(invoice, options = {}) {
  const c = calculateInvoice(invoice, options);
  const name = clientName(invoice);
  const tone = options.tone || (c.daysOverdue > 30 ? 'final' : c.daysOverdue > 7 ? 'firm' : 'polite');
  const subject = {
    polite: `Invoice ${c.number} — friendly reminder`,
    firm: `Invoice ${c.number} is ${c.daysOverdue} days overdue`,
    final: `Final notice: invoice ${c.number} (${c.formatted.amountDue} due)`,
  }[tone];
  const opening = {
    polite: `Hi ${name},\n\nA friendly reminder that invoice ${c.number} for ${c.formatted.total} is due${c.dueDate ? ` on ${c.dueDate}` : ''}.`,
    firm: `Hi ${name},\n\nInvoice ${c.number} was due on ${c.dueDate} and is now ${c.daysOverdue} days overdue. The outstanding balance is ${c.formatted.balance}.`,
    final: `Hi ${name},\n\nThis is a final notice for invoice ${c.number}, due ${c.dueDate} (${c.daysOverdue} days overdue). The amount now due is ${c.formatted.amountDue}${c.lateFeeMinor ? `, including a late fee of ${c.formatted.lateFee}` : ''}.`,
  }[tone];
  const closing = tone === 'final'
    ? '\n\nPlease pay or contact us today to agree a payment date, so we can avoid pausing further work.'
    : '\n\nIf you have already paid, please ignore this message. Otherwise, payment details are on the invoice — thank you.';
  return { tone, subject, body: opening + closing, daysOverdue: c.daysOverdue, amountDue: c.formatted.amountDue };
}

function partyLines(party) {
  if (!party) return [];
  if (typeof party === 'string') return [party];
  return [party.name, party.address, party.email, party.taxId ? `Tax ID: ${party.taxId}` : null].filter(Boolean);
}

function invoiceMarkdown(invoice, options = {}) {
  const c = calculateInvoice(invoice, options);
  const out = [`# Invoice ${c.number || ''}`.trim(), ''];
  out.push(`**From:** ${partyLines(invoice.seller).join(' · ') || '—'}`);
  out.push(`**To:** ${partyLines(invoice.client).join(' · ') || '—'}`);
  out.push(`**Issued:** ${c.issueDate || '—'}  `);
  out.push(`**Due:** ${c.dueDate || '—'}  `);
  out.push(`**Status:** ${c.status}`, '');
  out.push('| Description | Qty | Unit | Tax | Amount |', '|---|---:|---:|---:|---:|');
  c.lines.forEach((l) => out.push(`| ${l.description.replace(/\|/g, '\\|')} | ${l.quantity} | ${formatMoney(l.unitMinor, c.currency)} | ${l.taxRate}% | ${formatMoney(l.totalMinor, c.currency)} |`));
  out.push('', `- Subtotal: ${c.formatted.subtotal}`);
  if (c.discountMinor) out.push(`- Discount: -${c.formatted.discount}`);
  if (c.taxMinor) out.push(`- Tax: ${c.formatted.tax}`);
  if (c.shippingMinor) out.push(`- Shipping: ${c.formatted.shipping}`);
  out.push(`- **Total: ${c.formatted.total}**`, `- Paid: ${c.formatted.paid}`, `- **Balance due: ${c.formatted.amountDue}**`);
  if (invoice.notes) out.push('', invoice.notes);
  if (invoice.terms) out.push('', `_${invoice.terms}_`);
  return out.join('\n') + '\n';
}

function invoiceHtml(invoice, options = {}) {
  const c = calculateInvoice(invoice, options);
  const rows = c.lines.map((l) => `<tr><td>${escapeHtml(l.description)}</td><td class="n">${l.quantity}</td>`
    + `<td class="n">${formatMoney(l.unitMinor, c.currency)}</td><td class="n">${l.taxRate}%</td>`
    + `<td class="n">${formatMoney(l.totalMinor, c.currency)}</td></tr>`).join('\n');
  const totals = [
    ['Subtotal', c.formatted.subtotal],
    c.discountMinor ? ['Discount', `-${c.formatted.discount}`] : null,
    c.taxMinor ? ['Tax', c.formatted.tax] : null,
    c.shippingMinor ? ['Shipping', c.formatted.shipping] : null,
    ['Total', c.formatted.total], ['Paid', c.formatted.paid],
    c.lateFeeMinor ? ['Late fee', c.formatted.lateFee] : null,
    ['Balance due', c.formatted.amountDue],
  ].filter(Boolean).map(([k, v], i, arr) => `<tr${i === arr.length - 1 ? ' class="due"' : ''}><td>${k}</td><td class="n">${v}</td></tr>`).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>Invoice ${escapeHtml(c.number || '')}</title>
<style>body{font-family:system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#1a1a1a}
h1{font-size:28px;margin:0}.meta{color:#555}table{width:100%;border-collapse:collapse;margin:24px 0}
th,td{text-align:left;padding:8px;border-bottom:1px solid #ddd}.n{text-align:right}
.totals{width:280px;margin-left:auto}.due{font-weight:700;font-size:18px}
.badge{display:inline-block;padding:2px 10px;border:1px solid #999;border-radius:999px;text-transform:capitalize}
@media print{body{margin:0}}</style></head><body>
<h1>Invoice ${escapeHtml(c.number || '')}</h1>
<p><span class="badge">${escapeHtml(c.status)}</span></p>
<p class="meta">Issued ${escapeHtml(c.issueDate || '—')} · Due ${escapeHtml(c.dueDate || '—')}</p>
<p><strong>From</strong><br>${partyLines(invoice.seller).map(escapeHtml).join('<br>') || '—'}</p>
<p><strong>To</strong><br>${partyLines(invoice.client).map(escapeHtml).join('<br>') || '—'}</p>
<table><thead><tr><th>Description</th><th class="n">Qty</th><th class="n">Unit</th><th class="n">Tax</th><th class="n">Amount</th></tr></thead>
<tbody>${rows}</tbody></table>
<table class="totals">${totals}</table>
${invoice.notes ? `<p>${escapeHtml(invoice.notes)}</p>` : ''}
${invoice.terms ? `<p class="meta">${escapeHtml(invoice.terms)}</p>` : ''}
</body></html>\n`;
}

/* ---- CSV (quoted fields, commas and newlines inside quotes) ---- */
function parseCsv(text) {
  const rows = []; let row = []; let field = ''; let quoted = false;
  const src = String(text || '').replace(/\r\n/g, '\n');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}
function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function ledgerCsv(invoices, options = {}) {
  const header = ['number', 'client', 'currency', 'issueDate', 'dueDate', 'status', 'total', 'paid', 'balance', 'tax', 'daysOverdue'];
  const lines = [header.join(',')];
  (invoices || []).forEach((inv) => {
    const c = calculateInvoice(inv, options);
    lines.push([c.number, clientName(inv), c.currency, c.issueDate, c.dueDate, c.status,
      fromMinor(c.totalMinor, c.currency).toFixed(currencyOf(c.currency).exponent),
      fromMinor(c.paidMinor, c.currency).toFixed(currencyOf(c.currency).exponent),
      fromMinor(c.balanceMinor, c.currency).toFixed(currencyOf(c.currency).exponent),
      fromMinor(c.taxMinor, c.currency).toFixed(currencyOf(c.currency).exponent),
      c.daysOverdue].map(csvCell).join(','));
  });
  return lines.join('\n') + '\n';
}
/** Import invoices from CSV rows: number,client,currency,issueDate,dueDate,description,quantity,unitPrice,taxRate — one row per line item. */
function invoicesFromCsv(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim());
  const byNumber = new Map();
  rows.slice(1).forEach((row) => {
    const get = (name) => { const i = header.indexOf(name); return i >= 0 ? (row[i] || '').trim() : ''; };
    const number = get('number');
    if (!byNumber.has(number)) {
      byNumber.set(number, {
        number, client: { name: get('client') }, currency: get('currency') || 'USD',
        issueDate: get('issueDate') || undefined, dueDate: get('dueDate') || undefined, items: [],
      });
    }
    byNumber.get(number).items.push({
      description: get('description'), quantity: Number(get('quantity') || 1),
      unitPrice: get('unitPrice'), taxRate: Number(get('taxRate') || 0),
    });
  });
  return [...byNumber.values()];
}

module.exports = {
  CURRENCIES, STATUSES, FREQUENCIES,
  toMinor, fromMinor, formatMoney, parseDate, addDays, addMonths, daysBetween, todayIso,
  escapeHtml, calculateInvoice, validateInvoice, validateLedger, nextNumber,
  recurringSchedule, ledgerReport, reminderDraft, invoiceMarkdown, invoiceHtml,
  parseCsv, ledgerCsv, invoicesFromCsv, clientName,
};
