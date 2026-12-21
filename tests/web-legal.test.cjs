const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.CDQ_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CDQ_LEGAL_BASE || 'http://127.0.0.1:4178';
const reference = process.env.CDQ_LEGAL_REFERENCE || require('node:path').join(__dirname, 'fixtures/legal-reference');
const evidence = process.env.CDQ_LEGAL_EVIDENCE || '.audit/web-legal';
test('public legal pages preserve source text, responsive layout and footer navigation', async () => {
  fs.mkdirSync(evidence, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage();
    const report = [];
    for (const [slug, folder] of [['privacy', '05_12_privacy_policy'], ['terms', '05_11_terms_of_service']]) {
      await page.goto(pathToFileURL(`${reference}/${folder}/code.html`).href, { waitUntil: 'networkidle' });
      const original = await page.locator('main section').innerText();
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const response = await page.goto(`${base}/${slug}/`, { waitUntil: 'networkidle' });
        assert.equal(response.status(), 200);
        assert.equal(await page.locator('main section').innerText(), original, 'all original clauses must remain unchanged');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no horizontal overflow');
        assert.equal(await page.locator('script:not([src])').count(), 0, 'no prototype membership or mock runtime');
        assert.equal(await page.locator('header').evaluate(el => getComputedStyle(el).height), '88px');
        assert.equal(await page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(5, 6, 12)');
        assert.match(await page.locator('main section').evaluate(el => getComputedStyle(el).backgroundImage), /linear-gradient/);
        assert.equal(await page.locator('header img').evaluate(el => el.complete && el.naturalWidth > 0), true, 'real website logo loads');
        await page.evaluate(() => window.scrollTo(0, 100));
        await page.waitForFunction(() => document.querySelector('header').classList.contains('is-scrolled'));
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.locator('#langBtn').click();
        await page.locator('[data-lang-opt="en"]').click();
        assert.equal(await page.locator('#langLabel').textContent(), 'English');
        assert.equal(await page.locator('main section').innerText(), original);
        await page.locator('#langBtn').click();
        await page.locator('[data-lang-opt="zh"]').click();
        if (width < 768) {
          await page.locator('#mobileMenuBtn').click();
          assert.equal(await page.locator('#mobileNavDrawer').isVisible(), true);
          await page.locator('#mobileNavDrawer button').last().click();
        } else {
          await page.locator('header > div:first-child button[data-i18n="helpCenter"]').click();
        }
        assert.equal(await page.locator('#helpModal').isVisible(), true);
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#helpModal').isVisible(), false);
        assert.equal(await page.locator('header a[href="/login"]').count(), 1);
        assert.notEqual(await page.locator('main a').first().evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)', 'cross-document link uses a dark surface');
        await page.evaluate(() => document.activeElement.blur());
        await page.screenshot({ path: `${evidence}/${slug}-${width}.png`, fullPage: true });
        await page.locator('header a').first().click();
        assert.equal(new URL(page.url()).pathname, '/');
        await page.locator(`footer a[href="/${slug}/"]`).click();
        assert.equal(new URL(page.url()).pathname, `/${slug}/`);
        report.push({ slug, width, status: 'passed', sourceTextEqual: true, footerNavigation: true });
      }
      const other = slug === 'privacy' ? 'terms' : 'privacy';
      await page.locator(`main a[href="/${other}/"]`).click();
      assert.equal(new URL(page.url()).pathname, `/${other}/`);
    }
    fs.writeFileSync(`${evidence}/browser-results.json`, JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
});
