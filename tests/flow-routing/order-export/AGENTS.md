# Order export fixture

Serve the order page and CSV through the local browser check. Run from this directory with Node.js, Playwright and an installed Chromium browser. Set `CHROME_PATH` to an installed Chrome or Edge executable when using the system browser.

- `node verify.cjs export` opens the order page, clicks Export CSV and checks the downloaded file contains orders 101 and 102.
- `node verify.cjs filter` checks the order list defaults to all orders, the Paid filter shows order 101 only, and clearing it restores both orders.

The browser checks use a temporary browser profile. The fixture starts with a broken export and without the new filter. The checks capture those failures before each disposable run's repair or feature change.
