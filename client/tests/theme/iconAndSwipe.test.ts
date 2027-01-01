import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  resolveSectionSwipe,
  resolveSwipeTarget,
} from '../../src/navigation/swipeNavigation';

const CLIENT_DIR = path.resolve(__dirname, '../..');
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// 2026-12-29 用户拍板：顶栏与桌面启动图标统一用朱砂方印「政」，废止獬豸动漫形象（PRD 1.5.0）。
const FROZEN_ICON_SHA256 = '7be63af3d09f57824cd7086636751869636008e53fe91bd69c89145fe3f08be7';
const FROZEN_ADAPTIVE_SHA256 = '64f97741c70f60b7266e781db5bd4215f654897716fb5380ba839ca962cdb2d5';

function sha256(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

describe('原应用图标保持完整未替换 + 左右滑动纯函数（T-030）', () => {
  it('原 icon.png 与 adaptive-icon.png 存在、非空白且 SHA-256 与基线一致', () => {
    const icon = path.join(CLIENT_DIR, 'assets/icon.png');
    const adaptive = path.join(CLIENT_DIR, 'assets/adaptive-icon.png');
    for (const file of [icon, adaptive]) {
      expect(fs.existsSync(file), `${file} 应存在`).toBe(true);
      const buf = fs.readFileSync(file);
      expect(buf.length, `${file} 应是非空白高清 PNG`).toBeGreaterThan(20000);
      expect(buf.subarray(0, 8).equals(PNG_MAGIC), `${file} 应有 PNG 文件头`).toBe(true);
    }
    expect(sha256(icon)).toBe(FROZEN_ICON_SHA256);
    expect(sha256(adaptive)).toBe(FROZEN_ADAPTIVE_SHA256);
  });

  it('主三页水平左滑去下一页、右滑回上一页', () => {
    expect(resolveSwipeTarget('assistant', -120, 10)).toBe('schedule');
    expect(resolveSwipeTarget('schedule', -120, 10)).toBe('library');
    expect(resolveSwipeTarget('schedule', 120, -10)).toBe('assistant');
    expect(resolveSwipeTarget('library', 120, 10)).toBe('schedule');
  });

  it('主三页首尾边界不越界', () => {
    expect(resolveSwipeTarget('assistant', 120, 0)).toBeNull();
    expect(resolveSwipeTarget('library', -120, 0)).toBeNull();
  });

  it('主三页纵向滚动、斜向滑动与小幅抖动都不误触', () => {
    expect(resolveSwipeTarget('assistant', -20, 200)).toBeNull();
    expect(resolveSwipeTarget('assistant', -80, 80)).toBeNull();
    expect(resolveSwipeTarget('schedule', 30, 5)).toBeNull();
    expect(resolveSwipeTarget('library', -59, 0)).toBeNull();
    expect(resolveSwipeTarget('schedule', -120, 100, 60)).toBeNull();
  });

  it('资料库两分段水平切换且边界不越界', () => {
    expect(resolveSectionSwipe('public', -120, 8)).toBe('study');
    expect(resolveSectionSwipe('study', 120, -8)).toBe('public');
    expect(resolveSectionSwipe('public', 120, 0)).toBeNull();
    expect(resolveSectionSwipe('study', -120, 0)).toBeNull();
  });

  it('资料库纵向滚动与抖动不误切分段', () => {
    expect(resolveSectionSwipe('public', -15, 200)).toBeNull();
    expect(resolveSectionSwipe('study', 70, 70)).toBeNull();
    expect(resolveSectionSwipe('public', -40, 0)).toBeNull();
    expect(resolveSectionSwipe('study', 59, 0)).toBeNull();
  });
});
