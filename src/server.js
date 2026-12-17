'use strict';
/** BL-3 local studio server. Binds 127.0.0.1 only; no data leaves the machine. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const bl3 = require('./bl3');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const EXAMPLES_DIR = path.join(__dirname, '..', 'examples');
const MAX_BODY = 1024 * 1024;

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) { reject(new Error('Request body too large.')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) { resolve({}); return; }
      try { resolve(JSON.parse(text)); } catch { reject(new Error('Body must be JSON.')); }
    });
    req.on('error', reject);
  });
}

const ROUTES = {
  'POST /api/calc': (body) => {
    const validation = bl3.validateInvoice(body.invoice || body, { today: body.today });
    return { ok: validation.ok, score: validation.score, errors: validation.errors, warnings: validation.warnings, calculation: validation.calculation };
  },
  'POST /api/report': (body) => bl3.ledgerReport(body.invoices || [], { today: body.today }),
  'POST /api/export': (body) => {
    const invoice = body.invoice || {};
    const formats = {
      html: () => bl3.invoiceHtml(invoice, { today: body.today }),
      markdown: () => bl3.invoiceMarkdown(invoice, { today: body.today }),
      reminder: () => { const d = bl3.reminderDraft(invoice, { today: body.today, tone: body.tone }); return `Subject: ${d.subject}\n\n${d.body}`; },
    };
    if (!formats[body.format]) throw new Error('Format must be html, markdown or reminder.');
    return { format: body.format, text: formats[body.format]() };
  },
  'POST /api/recurring': (body) => ({ dates: bl3.recurringSchedule(body) }),
  'GET /api/example': () => JSON.parse(fs.readFileSync(path.join(EXAMPLES_DIR, 'ledger.json'), 'utf8')),
};

function startServer(port = 4183) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const routeKey = `${req.method} ${url.pathname}`;
    try {
      if (ROUTES[routeKey]) {
        const body = req.method === 'POST' ? await readBody(req) : {};
        sendJson(res, 200, ROUTES[routeKey](body));
        return;
      }
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        const html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': html.length });
        res.end(html);
        return;
      }
      sendJson(res, 404, { error: 'Not found.' });
    } catch (e) {
      sendJson(res, 400, { error: e.message });
    }
  });
  server.listen(port, '127.0.0.1');
  return server;
}

module.exports = { startServer, ROUTES };
