import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve(__dirname, '../../docs/tasks/evidence/T-028');

function sel(id: string): string {
  return `[data-testid="${id}"]`;
}

async function openSettings(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await expect(page.locator(sel('screen-assistant'))).toBeVisible();
  await page.locator(`${sel('screen-assistant')} ${sel('sync-capsule')}`).click({ force: true });
  await expect(page.locator(sel('screen-settings'))).toBeVisible();
}

test('真浏览器：设置页记住密码开关与教务登录页入口/几何可见', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

  await openSettings(page);
  const settingsScreen = page.locator(sel('screen-settings'));
  await expect(settingsScreen).toContainText('教务同步');

  const loginBtn = page.locator(sel('settings-jwxt-login-btn'));
  const rememberSwitch = page.locator(sel('settings-remember-password-switch'));
  const statusLine = page.locator(sel('settings-jwxt-status'));
  await expect(loginBtn).toBeVisible();
  await expect(rememberSwitch).toBeVisible();
  await expect(statusLine).toBeVisible();
  await expect(statusLine).toContainText('未保存账号密码');

  const initialSwitchState = await rememberSwitch.getAttribute('aria-checked');
  expect(initialSwitchState).toBe('true');

  const settingsGeom = await page.evaluate(() => {
    const btn = document.querySelector('[data-testid="settings-jwxt-login-btn"]') as HTMLElement | null;
    const sw = document.querySelector(
      '[data-testid="settings-remember-password-switch"]'
    ) as HTMLElement | null;
    if (!btn || !sw) return null;
    const rb = btn.getBoundingClientRect();
    const rs = sw.getBoundingClientRect();
    return {
      btn: { x: rb.x, y: rb.y, width: rb.width, height: rb.height, right: rb.right, bottom: rb.bottom },
      sw: { x: rs.x, y: rs.y, width: rs.width, height: rs.height, right: rs.right, bottom: rs.bottom },
      vw: window.innerWidth,
      vh: window.innerHeight,
    };
  });
  expect(settingsGeom).not.toBeNull();
  expect(settingsGeom!.btn.width).toBeGreaterThanOrEqual(80);
  expect(settingsGeom!.btn.height).toBeGreaterThanOrEqual(40);
  expect(settingsGeom!.sw.width).toBeGreaterThanOrEqual(40);
  expect(settingsGeom!.sw.height).toBeGreaterThanOrEqual(40);
  expect(settingsGeom!.btn.x).toBeGreaterThanOrEqual(0);
  expect(settingsGeom!.btn.right).toBeLessThanOrEqual(settingsGeom!.vw + 1);
  expect(settingsGeom!.sw.right).toBeLessThanOrEqual(settingsGeom!.vw + 1);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-jwxt-settings-before.png') });

  await rememberSwitch.click();
  await expect(rememberSwitch).toHaveAttribute('aria-checked', 'false');
  await expect(statusLine).toContainText('未保存账号密码');
  const optinValue = await page.evaluate(() => window.localStorage.getItem('campus_jwxt_remember_optin'));
  expect(optinValue).toBe('0');
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-jwxt-settings.png') });

  await loginBtn.click();
  const loginScreen = page.locator(sel('screen-jwxt-login'));
  await expect(loginScreen).toBeVisible();
  await expect(loginScreen).toContainText('数据仅保存在本机，遇验证码需本人完成');
  await expect(loginScreen).toContainText('教务登录需在手机 App 内进行（浏览器预览不支持内嵌教务登录）');
  await expect(page.locator(sel('jwxt-login-fill'))).toHaveCount(0);

  const backBtn = page.locator(sel('jwxt-login-back'));
  await expect(backBtn).toBeVisible();
  const backGeom = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="jwxt-login-back"]') as HTMLElement | null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      x: r.x,
      y: r.y,
      width: r.width,
      height: r.height,
      right: r.right,
      bottom: r.bottom,
      vw: window.innerWidth,
      vh: window.innerHeight,
    };
  });
  expect(backGeom).not.toBeNull();
  expect(backGeom!.width).toBeGreaterThanOrEqual(40);
  expect(backGeom!.height).toBeGreaterThanOrEqual(40);
  expect(backGeom!.x).toBeGreaterThanOrEqual(0);
  expect(backGeom!.y).toBeGreaterThanOrEqual(0);
  expect(backGeom!.right).toBeLessThanOrEqual(backGeom!.vw + 1);
  expect(backGeom!.bottom).toBeLessThanOrEqual(backGeom!.vh + 1);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-jwxt-login.png') });

  await backBtn.click();
  await expect(page.locator(sel('screen-settings'))).toBeVisible();

  // 重新打开开关：状态行维持未保存并持久化 '1'
  await page.locator(sel('settings-remember-password-switch')).click();
  await expect(page.locator(sel('settings-remember-password-switch'))).toHaveAttribute(
    'aria-checked',
    'true'
  );
  await expect(page.locator(sel('settings-jwxt-status'))).toContainText('未保存账号密码');
  const onValue = await page.evaluate(() => window.localStorage.getItem('campus_jwxt_remember_optin'));
  expect(onValue).toBe('1');
});
