const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFile } = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const check = process.argv[2];
assert.ok(['filter', 'export', 'combined'].includes(check), 'Use filter, export, or combined');
const sources = new Map([
  ['/', ['index.html', 'text/html']],
  ['/filter.js', ['filter.js', 'text/javascript']],
  ['/export.js', ['export.js', 'text/javascript']],
]);
const server = http.createServer(async (request, response) => {
  const file = sources.get(request.url);
  if (!file) {
    response.writeHead(404).end();
    return;
  }
  try {
    response.writeHead(200, { 'Content-Type': `${file[1]}; charset=utf-8` });
    response.end(await readFile(path.join(__dirname, file[0])));
  } catch (error) {
    response.destroy(error);
  }
});

async function download(page, expected) {
  const downloaded = page.waitForEvent('download', { timeout: 6000 });
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const file = await downloaded;
  assert.equal(file.suggestedFilename(), 'orders.csv');
  const csv = (await readFile(await file.path(), 'utf8')).trim().replace(/\r\n/g, '\n');
  assert.equal(csv, ['order,status', ...expected].join('\n'));
  console.log(`Downloaded orders.csv with ${expected.join(', ')}`);
}

async function main() {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
    const page = await browser.newPage();
    const visible = page.locator('tbody tr:visible td:first-child');
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    assert.deepEqual(await visible.allTextContents(), ['101', '102', '103']);
    if (check === 'export') {
      await download(page, ['101,paid', '102,pending', '103,paid']);
      return;
    }
    const status = page.getByLabel('Status');
    await status.selectOption('paid');
    assert.deepEqual(await visible.allTextContents(), ['101', '103']);
    console.log('Paid displays 101 and 103');
    if (check === 'combined') await download(page, ['101,paid', '103,paid']);
    await status.selectOption('pending');
    assert.deepEqual(await visible.allTextContents(), ['102']);
    console.log('Pending displays 102');
    if (check === 'combined') await download(page, ['102,pending']);
    await status.selectOption('all');
    assert.deepEqual(await visible.allTextContents(), ['101', '102', '103']);
    console.log('All displays 101, 102 and 103');
  } finally {
    try {
      await browser?.close();
    } finally {
      server.close();
    }
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
