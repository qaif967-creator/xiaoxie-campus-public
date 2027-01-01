import { afterEach, describe, expect, it } from 'vitest';

/**
 * 运行时判定回归测试（R-29 / R-31 真机回归）：
 * React Native / Hermes 里 `window` 与 `document` 都可能存在，
 * 早先直接用 `typeof window !== 'undefined'` 判 Web，导致安卓端误走浏览器分支、
 * 本地 SQLite 从不打开、导入的学习资料只留在内存里（杀 App 即丢）。
 * 这里用假全局复现该环境，锁死判定顺序：先排除 ReactNative，再看浏览器全局。
 */

const scope = globalThis as unknown as Record<string, unknown>;
const original = {
  window: scope.window,
  document: scope.document,
  navigator: scope.navigator,
};

function setGlobal(key: 'window' | 'document' | 'navigator', value: unknown): void {
  Object.defineProperty(scope, key, { value, configurable: true, writable: true });
}

describe('runtime/webRuntime（原生端不得误判为浏览器）', () => {
  afterEach(() => {
    setGlobal('window', original.window);
    setGlobal('document', original.document);
    setGlobal('navigator', original.navigator);
  });

  it('Hermes/ReactNative 里即使挂了 window 与 document，也判为原生', async () => {
    setGlobal('window', {});
    setGlobal('document', {});
    setGlobal('navigator', { product: 'ReactNative' });
    const { isReactNativeRuntime, isWebRuntime } = await import('../../src/runtime/webRuntime');
    expect(isWebRuntime()).toBe(false);
    expect(isReactNativeRuntime()).toBe(true);
  });

  it('真浏览器（Expo Web）判为 Web', async () => {
    setGlobal('window', {});
    setGlobal('document', {});
    setGlobal('navigator', { product: 'Gecko' });
    const { isReactNativeRuntime, isWebRuntime } = await import('../../src/runtime/webRuntime');
    expect(isWebRuntime()).toBe(true);
    expect(isReactNativeRuntime()).toBe(false);
  });

  it('纯 Node（单测环境）判为非 Web 且非 RN', async () => {
    setGlobal('window', undefined);
    setGlobal('document', undefined);
    setGlobal('navigator', undefined);
    const { isReactNativeRuntime, isWebRuntime } = await import('../../src/runtime/webRuntime');
    expect(isWebRuntime()).toBe(false);
    expect(isReactNativeRuntime()).toBe(false);
  });

  it('红笔存储在 vitest 下仍走内存库，不因判定改造而崩', async () => {
    setGlobal('navigator', { product: 'ReactNative' });
    const { getStudyStore } = await import('../../src/study/studyRuntime');
    const store = getStudyStore();
    const res = store.importDoc({
      title: '回归测试资料',
      sourceType: 'txt',
      text: '第一章 无套利原理\n远期价格等于现货价格乘以复利因子，现金交割只结算差额部分。',
    });
    expect(res.docId).toBeGreaterThan(0);
    expect(res.knowledgeCount).toBeGreaterThan(0);
    expect(Array.isArray(store.listToday('2026-12-29'))).toBe(true);
  });
});
