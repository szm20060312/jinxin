import { test, expect, type Page } from '@playwright/test';
import { createInitialState } from '../../src/engine/gameState';
import type { GameState } from '../../src/types';

const player = 'test-player';
const key = 'jinxin_save_' + player;

async function start(page: Page, state: GameState) {
  await page.route('**/api/auth/**', route => route.fulfill({
    json: { success: true, username: player, token: 'test-token', expiresIn: 3600 },
  }));
  await page.addInitScript(({ initial, key, player }) => {
    if (!localStorage.getItem(key)) {
      localStorage.setItem(key, JSON.stringify({ state: initial, savedAt: '2026-01-01T00:00:00Z', version: '0.1.0' }));
      localStorage.setItem('jinxin_current_user', player);
      localStorage.setItem('jinxin_session_token', 'test-token');
    }
  }, { initial: state, key, player });
  await page.goto('/');
  const skip = page.getByTitle('跳过教程');
  if (await skip.isVisible({ timeout: 1500 })) await skip.click();
  else {
    await page.waitForTimeout(650);
    if (await skip.isVisible()) await skip.click();
  }
}

async function saved(page: Page): Promise<GameState> {
  await page.getByRole('button', { name: /存档/ }).first().click();
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)!).state, key);
}

test('困难模式分号详情与余额一致', async ({ page }) => {
  await start(page, createInitialState('hard'));
  await page.getByRole('button', { name: /分号详情/ }).click();
  await expect(page.locator('.app-main')).toContainText('60,000');
});

test('招聘学徒只扣五百两', async ({ page }) => {
  await start(page, createInitialState());
  await page.getByRole('button', { name: /伙友名册/ }).click();
  await page.getByRole('button', { name: /招募伙友/ }).click();
  await page.getByRole('button', { name: /礼聘入号/ }).first().click();
  const state = await saved(page);
  expect(state.resources.silver.headquarters).toBe(499500);
  expect(state.staff).toHaveLength(9);
});

test('五年以后可以继续经营', async ({ page }) => {
  const initial = createInitialState();
  initial.date = { year: 1812, season: 4, day: 1 };
  initial.phase = 'quarterly';
  await start(page, initial);
  const advance = page.getByRole('button', { name: /颁布号规/ });
  for (let i = 0; i < 3 && !(await advance.isVisible()); i++) {
    const event = page.locator('.app-main .btn--lg').first();
    if (await event.isVisible()) await event.click();
    await page.waitForTimeout(250);
  }
  await advance.click();
  const major = page.getByRole('heading', { name: '重大事件' });
  await expect(page.locator('.app-main')).toContainText(/重大事件|年终合账/);
  if (await major.isVisible()) await page.locator('.app-main .btn--lg:enabled').first().click();
  await expect(page.getByRole('heading', { name: /年终合账/ }).first()).toBeVisible({ timeout: 5000 });
});
