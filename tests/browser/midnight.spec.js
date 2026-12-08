import {test, expect} from '@playwright/test';

for (const selected of ['2026-12-08', '2026-12-10']) {
 test(`rolls over at midnight with ${selected} selected`, async ({page}) => {
  await page.route('**/site-config.json', r => r.fulfill({json:{}}));
  await page.route('https://maps.google.com/**', r => r.fulfill({body:''}));
  await page.clock.install({time: new Date('2026-12-08T16:59:00Z')});
  await page.clock.pauseAt(new Date('2026-12-08T16:59:55Z'));
  await page.goto('/');
  await expect(page.locator('#slots button').first()).toBeVisible();
  await page.locator(`[data-day="${selected}"]`).click();
  const days=page.locator('#days [data-day]');
  await page.clock.runFor(4999);
  await expect(days.first()).toHaveAttribute('data-day','2026-12-08');
  await expect(days.last()).toHaveAttribute('data-day','2026-12-17');
  await page.clock.runFor(1);
  await expect(days.first()).toHaveAttribute('data-day','2026-12-09');
  await expect(days.first()).toContainText('Hôm nay');
  await expect(days.last()).toHaveAttribute('data-day','2026-12-18');
  await expect(page.locator('#days [aria-pressed="true"]')).toHaveAttribute('data-day',selected==='2026-12-08'?'2026-12-09':selected);
  await days.last().click();
  await expect(page.locator('#slots button').first()).toBeEnabled();
 });
}
