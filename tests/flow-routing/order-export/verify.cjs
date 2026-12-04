const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFile } = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const check = process.argv[2];
assert.ok(['export', 'filter'].includes(check), 'Usage: node verify.cjs export|filter');

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/orders.csv', ['orders.csv', 'text/csv; charset=utf-8']],
]);
const server = http.createServer(async (request, response) => {
  const file = files.get(request.url);
  if (file) {
    response.writeHead(200, { 'Content-Type': file[1] });
    response.end(await readFile(path.join(__dirname, file[0])));
  } else {
    response.writeHead(404).end('Not found');
  }
  if (request.url.endsWith('.csv')) server.emit('export', request.url, response.statusCode);
});

async function verifyExport(page) {
  const request = once(server, 'export', { signal: AbortSignal.timeout(6000) });
  const downloaded = page.waitForEvent('download', { timeout: 6000 }).catch(() => null);
  await page.getByRole('link', { name: 'Export CSV' }).click();
  const [url, status] = await request;
  console.log(`Export CSV click -> GET ${url} -> HTTP ${status}`);
  assert.equal(status, 200, 'Export CSV must return HTTP 200');
  const download = await downloaded;
  assert.ok(download, 'Browser must save a download');
  assert.equal(download.suggestedFilename(), 'orders.csv');
  const csv = await readFile(await download.path(), 'utf8');
  assert.equal(csv.trim().replace(/\r\n/g, '\n'), 'order,status\n101,paid\n102,pending');
  console.log('Downloaded orders.csv with orders 101 (paid) and 102 (pending)');
}

async function verifyFilter(page) {
  const status = page.getByLabel('Status', { exact: true });
  const visibleOrders = page.locator('tbody tr:visible td:first-child');
  assert.deepEqual(await visibleOrders.allTextContents(), ['101', '102']);
  console.log('Default: 101, 102');
  assert.equal(await status.count(), 1, 'Order list must offer a Status filter');
  await status.selectOption({ label: 'Paid' });
  assert.deepEqual(await visibleOrders.allTextContents(), ['101']);
  console.log('Paid: 101');
  await status.selectOption({ label: 'All' });
  assert.deepEqual(await visibleOrders.allTextContents(), ['101', '102']);
  console.log('All: 101, 102');
}

async function main() {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await (check === 'export' ? verifyExport : verifyFilter)(page);
  } finally {
    try {
      await browser?.close();
    } finally {
      server.close();
    }
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
