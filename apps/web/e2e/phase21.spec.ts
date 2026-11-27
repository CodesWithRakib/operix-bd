import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const DEV_PASSWORD = 'OperixDev#2026';

async function assertCleanA11yAndLayout(page: Page, routeLabel: string) {
  await page.waitForLoadState('networkidle');
  await expect(page).toHaveTitle(/Operix BD/, { timeout: 15_000 });

  const overflowPx = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflowPx, `${routeLabel} horizontal overflow`).toBeLessThanOrEqual(2);

  const axeResults = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  const severe = axeResults.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  if (severe.length > 0) {
    console.error(
      `[A11y Violation on ${routeLabel}]`,
      JSON.stringify(
        severe.map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          nodes: v.nodes.slice(0, 3).map((n) => n.html),
        })),
        null,
        2,
      ),
    );
  }
  expect(severe, `Zero critical/serious WCAG 2.1 AA violations on ${routeLabel}`).toEqual([]);
}

async function loginAs(page: Page, email: string) {
  await page.context().addCookies([
    {
      name: 'operix_locale',
      value: 'en',
      domain: 'localhost',
      path: '/',
    },
  ]);
  await page.goto('/login');
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(DEV_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => !url.pathname.endsWith('/login'), { timeout: 20_000 });
}

test.describe('Phase 21 Full E2E, Accessibility (TEST-136) & Localization (TEST-137)', () => {
  test('[TEST-136 / TEST-137] /login passes WCAG 2.1 AA, responsive layout, and EN/BN locale switch', async ({
    page,
  }) => {
    await page.context().addCookies([
      { name: 'operix_locale', value: 'en', domain: 'localhost', path: '/' },
    ]);
    await page.goto('/login');
    await assertCleanA11yAndLayout(page, '/login (en)');
    await expect(page.getByRole('heading', { level: 3 })).toContainText('Operix BD');

    // Switch to Bangla via AuthShell locale button and verify Bangla content
    const localeBtn = page.getByRole('button', { name: /বাংলা|English|Switch display language|ভাষা/i });
    await localeBtn.click();
    await expect(page.getByRole('heading', { level: 3 })).toContainText('অপেরিক্স বিডি', {
      timeout: 15_000,
    });
    await assertCleanA11yAndLayout(page, '/login (bn)');
  });

  test('[TEST-136] Operations Executive traverses Inbox, Orders, and Security Settings with 0 WCAG severe issues', async ({
    page,
  }) => {
    await loginAs(page, 'exec@local.operixbd.com');

    await page.goto('/app/inbox');
    await expect(page).toHaveURL(/\/app\/inbox/);
    await assertCleanA11yAndLayout(page, '/app/inbox');

    await page.goto('/app/operations/orders');
    await expect(page).toHaveURL(/\/app\/operations\/orders/);
    await assertCleanA11yAndLayout(page, '/app/operations/orders');

    await page.goto('/app/settings/security');
    await expect(page).toHaveURL(/\/app\/settings\/security/);
    await assertCleanA11yAndLayout(page, '/app/settings/security');
  });

  test('[TEST-136] Client Owner traverses Portal Dashboard, Business Settings Export & Security Ledger with 0 WCAG severe issues', async ({
    page,
  }) => {
    await loginAs(page, 'client@local.operixbd.com');

    await expect(page).toHaveURL(/\/portal\/dashboard/);
    await assertCleanA11yAndLayout(page, '/portal/dashboard');

    await page.goto('/portal/settings/business');
    await expect(page.getByRole('heading', { name: /Data Portability/i })).toBeVisible();
    await assertCleanA11yAndLayout(page, '/portal/settings/business');

    await page.goto('/app/settings/security');
    await page.getByRole('tab', { name: /Consent Ledger/i }).click();
    await expect(page.getByRole('heading', { name: /Consent Audit Ledger/i })).toBeVisible();
    await assertCleanA11yAndLayout(page, '/app/settings/security?tab=consents');
  });
});
