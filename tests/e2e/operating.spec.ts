import { test, expect, type Page } from '@playwright/test';
import { createInitialState } from '../../src/engine/gameState';
import { STORY_HANKOU_FLOOD } from '../../src/data/events';
import { serializeSave } from '../../src/utils/gameStorage';
import type { GameState } from '../../src/types';

const player = 'test-player';
const key = 'jinxin_save_' + player;

async function start(page: Page, state: GameState, currentFormat = false) {
  await page.route('**/api/auth/**', route => route.fulfill({
    json: { success: true, username: player, token: 'test-token', expiresIn: 3600 },
  }));
  const archive = currentFormat ? serializeSave(player, state) : JSON.stringify({ state, savedAt: '2026-01-01T00:00:00Z', version: '0.1.0' });
  await page.addInitScript(({ archive, key, player }) => {
    if (!localStorage.getItem(key)) {
      localStorage.setItem(key, archive);
      localStorage.setItem('jinxin_current_user', player);
      localStorage.setItem('jinxin_session_token', 'test-token');
    }
  }, { archive, key, player });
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

async function checkWidth(page: Page) {
  const dimensions = await page.evaluate(() => ({
    actual: document.documentElement.scrollWidth, viewport: window.innerWidth,
  }));
  expect(dimensions.actual, '页面不得横向溢出').toBeLessThanOrEqual(dimensions.viewport + 1);
}

async function loadState(page: Page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)!).state as GameState, key);
}

async function completeFirstYear(page: Page, reloadAnnual: boolean) {
  for (let turn = 0; turn < 25; turn++) {
    const current = await loadState(page);
    if (current.completedQuarters === 4 && current.phase === 'morning') return current;
    await checkWidth(page);
    if (current.phase === 'morning') {
      await page.getByRole('button', { name: /进入季度决策/ }).click();
    } else if (current.phase === 'event') {
      await page.locator('.app-main .btn--lg:enabled').first().click();
    } else if (current.phase === 'quarterly') {
      await page.getByRole('button', { name: /颁布号规/ }).click();
    } else if (current.phase === 'annual') {
      if (current.annualStep === 1) {
        const accepts = page.getByRole('button', { name: '采信解释' });
        while (await accepts.count()) await accepts.first().click();
        await page.getByRole('button', { name: /对账完毕/ }).click();
      } else if (current.annualStep === 2) {
        await page.getByRole('button', { name: /厚积薄发/ }).click();
        if (reloadAnnual) {
          const balance = (await loadState(page)).resources.silver.headquarters;
          await page.reload();
          await expect(page.getByRole('heading', { name: /第三步：人事评定/ })).toBeVisible();
          expect((await loadState(page)).resources.silver.headquarters).toBe(balance);
        }
      } else if (current.annualStep === 3) {
        await page.getByRole('button', { name: /评定完毕/ }).click();
      } else {
        await page.getByRole('button', { name: /固本培元/ }).click();
      }
    } else throw new Error('首年出现意外阶段 ' + current.phase);
    await expect.poll(async () => (await loadState(page)).revision).toBeGreaterThan(current.revision);
  }
  throw new Error('首年未完成');
}

for (const width of [360, 390, 768, 1024, 1440]) {
  test('从登录到首年合账无横向溢出 · ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/api/auth/**', route => route.fulfill({
      json: { success: true, username: player, token: 'test-token', expiresIn: 3600 },
    }));
    await page.goto('/');
    await checkWidth(page);
    await page.getByPlaceholder('请输入您的名号').fill(player);
    await page.getByPlaceholder('请输入密令').fill('test-only');
    await page.getByRole('button', { name: '进入票号' }).click();
    await page.getByRole('button', { name: '跳过 »' }).click();
    await checkWidth(page);
    await page.getByRole('button', { name: /普通模式/ }).click();
    await checkWidth(page);
    await page.getByRole('button', { name: '开始游戏' }).click();
    await expect(page.getByTitle('跳过教程')).toBeVisible();
    await page.getByTitle('跳过教程').click();
    await expect(page.getByRole('button', { name: /进入季度决策/ })).toBeVisible();
    await checkWidth(page);
    const state = await completeFirstYear(page, width === 390);
    expect(state.completedQuarters).toBe(4);
    expect(state.date.year).toBe(1809);
    expect(state.annualHistory).toHaveLength(1);
    expect(state.annualHistory[0].complete).toBe(true);
    await checkWidth(page);
    if (width === 390 || width === 1440) {
      await page.waitForTimeout(450);
      await page.screenshot({ path: 'test-results/first-year-' + width + '.png', fullPage: true, animations: 'disabled' });
    }
  });
}

test('人脉和人才行动只能每季执行一次，刷新后保留效果', async ({ page }) => {
  await start(page, createInitialState());
  const before = await loadState(page);
  await page.getByRole('button', { name: /官府引荐/ }).click();
  const next = await loadState(page);
  expect(next.resources.connections.government).toBe(before.resources.connections.government - 15);
  expect(next.marketBoost).toBe(.15);
  await expect(page.getByRole('button', { name: /东家援资/ })).toBeDisabled();
  await page.reload();
  await expect(page.getByRole('button', { name: /官府引荐/ })).toBeDisabled();
  await page.getByRole('button', { name: /伙友名册/ }).click();
  await page.getByRole('button', { name: /专训 \+3 月/ }).first().click();
  const trained = await loadState(page);
  expect(trained.staff[0].monthsTrained).toBe(before.staff[0].monthsTrained + 3);
  expect(trained.resources.silver.headquarters).toBe(before.resources.silver.headquarters - 1000);
  await expect(page.getByRole('button', { name: /专训 \+3 月/ }).first()).toBeDisabled();
});

test('终局确认支持键盘取消，焦点回归', async ({ page }) => {
  await start(page, createInitialState());
  await page.getByRole('button', { name: /结束游戏/ }).click();
  const ending = page.getByRole('button', { name: '功成身退' });
  await ending.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: '取消' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(ending).toBeFocused();
  expect((await loadState(page)).phase).toBe('morning');
});

test('同一账号第二个标签页只读，关闭原页后刷新可接管', async ({ page, context }) => {
  await start(page, createInitialState());
  await expect(page.getByRole('button', { name: '新局' })).toBeEnabled();
  const initial = await loadState(page);
  const other = await context.newPage();
  await other.route('**/api/auth/**', route => route.fulfill({
    json: { success: true, username: player, token: 'test-token', expiresIn: 3600 },
  }));
  await other.goto('/');
  await expect(other.getByRole('alert')).toContainText('其他页面经营');
  await expect(other.getByRole('button', { name: '新局' })).toBeDisabled();
  await other.getByRole('button', { name: /进入季度决策/ }).click();
  expect((await loadState(page)).revision).toBe(initial.revision);
  await page.close();
  await other.reload();
  await expect(other.getByRole('button', { name: '新局' })).toBeEnabled();
});

test('季度模拟成长、密押和日期在界面持久化', async ({ page }) => {
  const initial = createInitialState('normal', 44);
  initial.phase = 'quarterly';
  await start(page, initial);
  await page.getByRole('button', { name: /颁布号规/ }).click();
  await expect(page.locator('.app-header__date')).toContainText('夏季');
  const next = await loadState(page);
  expect(next.cipher.monthsUsed).toBe(3);
  expect(next.staff[0].monthsTrained).toBe(15);
  expect(next.logs.join('\n')).toContain('1808年春季终');
  await page.reload();
  await expect(page.locator('.app-header__date')).toContainText('夏季');
  expect((await loadState(page)).cipher.monthsUsed).toBe(3);
});

test('后续主线处理后返回本季摘要，已结年账不重复', async ({ page }) => {
  const initial = createInitialState('normal', 44);
  initial.date = { year: 1809, season: 2, day: 1 };
  initial.phase = 'event';
  initial.annualLedger = { year: 1808, branchReports: [], totalProfit: 0, totalLoss: 0, discrepancies: [] };
  initial.eventQueue = [STORY_HANKOU_FLOOD];
  initial.eventReturn = 'morning';
  await start(page, initial, true);
  await page.locator('.app-main .btn--lg:enabled').first().click();
  await expect(page.getByRole('button', { name: /进入季度决策/ })).toBeVisible();
  expect((await loadState(page)).annualLedger).toBeNull();
});

test('账号切换与注销隔离存档，失效会话返回登录', async ({ page }) => {
  await page.route('**/api/auth/**', async route => {
    const url = route.request().url();
    const data = route.request().postDataJSON() ?? {};
    if (url.endsWith('/session')) {
      await route.fulfill({ status: 401, json: { success: false } });
    } else if (url.endsWith('/login')) {
      await route.fulfill({ json: { success: true, username: data.username, token: 'test-' + data.username, expiresIn: 3600 } });
    } else await route.fulfill({ json: { success: true } });
  });
  await page.goto('/');
  const signIn = async (name: string) => {
    await page.getByPlaceholder('请输入您的名号').fill(name);
    await page.getByPlaceholder('请输入密令').fill('test-only');
    await page.getByRole('button', { name: '进入票号' }).click();
  };
  const newGame = async (difficulty: RegExp) => {
    await page.getByRole('button', { name: '跳过 »' }).click();
    await page.getByRole('button', { name: difficulty }).click();
    await page.getByRole('button', { name: '开始游戏' }).click();
    await page.getByTitle('跳过教程').click();
  };
  await signIn('AccountA');
  await newGame(/普通模式/);
  await page.getByRole('button', { name: '退出', exact: true }).click();
  await signIn('AccountB');
  await newGame(/困难模式/);
  const balances = await page.evaluate(() => ['AccountA','AccountB'].map(name => JSON.parse(localStorage.getItem('jinxin_save_' + name)!).state.resources.silver.totalSilver));
  expect(balances).toEqual([770000, 310000]);
  await page.reload();
  await expect(page.getByRole('button', { name: '进入票号' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('jinxin_save_AccountB'))).not.toBeNull();
});

test('静音切换、教程重看与退出流程', async ({ page }) => {
  await start(page, createInitialState());
  const mute = page.getByTitle('静音', { exact: true });
  await mute.click();
  await expect(page.getByTitle('取消静音')).toBeVisible();
  await page.getByRole('button', { name: '教程', exact: true }).click();
  const guide = page.getByRole('dialog', { name: '新手教程' });
  await expect(guide).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(guide).not.toBeVisible();
  await expect(page.getByTitle('取消静音')).toBeVisible();
  await page.getByTitle('取消静音').click();
  await expect(mute).toBeVisible();
});

test('Vite 本地隔离认证直接注册、登录及刷新验证', async ({ page }) => {
  const account = 'Local' + Math.floor(Math.random() * 100000);
  await page.goto('/');
  await page.getByRole('button', { name: '注册', exact: true }).click();
  await page.getByPlaceholder('取一个响亮的名号').fill(account);
  await page.getByPlaceholder('请输入密令').fill('local-test-password');
  await page.getByPlaceholder('请再次输入密令').fill('local-test-password');
  await page.getByRole('button', { name: '开设新号' }).click();
  await page.getByRole('button', { name: '跳过 »' }).click();
  await page.getByRole('button', { name: /普通模式/ }).click();
  await page.getByRole('button', { name: '开始游戏' }).click();
  await page.getByTitle('跳过教程').click();
  await expect(page.getByText('大掌柜：' + account)).toBeVisible();
  await page.reload();
  await expect(page.getByText('大掌柜：' + account)).toBeVisible();
  await page.getByRole('button', { name: '退出', exact: true }).click();
  await expect(page.getByRole('button', { name: '进入票号' })).toBeVisible();
});

test('390 像素触摸模式下切换经营导航与提交季度选择', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    await start(page, createInitialState('normal', 99));
    await page.getByRole('navigation', { name: '经营导航' }).getByRole('button', { name: '分号', exact: true }).tap();
    await expect(page.getByRole('heading', { name: /分号网络/ })).toBeVisible();
    await page.getByRole('navigation', { name: '经营导航' }).getByRole('button', { name: '经营', exact: true }).tap();
    await page.getByRole('button', { name: /进入季度决策/ }).tap();
    if ((await loadState(page)).phase === 'event') await page.locator('.app-main .btn--lg:enabled').first().tap();
    await page.getByRole('button', { name: /维持不变/ }).tap();
    await page.getByRole('button', { name: /颁布号规/ }).tap();
    await expect.poll(async () => (await loadState(page)).completedQuarters).toBe(1);
    await checkWidth(page);
  } finally { await context.close(); }
});
