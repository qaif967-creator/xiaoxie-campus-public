/**
 * 红笔存储运行时单例：Web 走内存+localStorage，原生走 expo-sqlite（campus_local.db）。
 * 全部本地，零网络。
 */
import { createMemoryStudyStore, wrapLocalSql, type StudyStoreApi } from './studyBackend';
import { isWebRuntime as isBrowserRuntime } from '../runtime/webRuntime';

export { todayIsoLocal } from './studyBackend';

function usesWebStudyStore(): boolean {
  // vitest 在 node 里跑，也没有 window/document，需要显式走内存库
  if (typeof process !== 'undefined' && (process.env as Record<string, string | undefined>)?.VITEST === 'true') {
    return true;
  }
  return isBrowserRuntime();
}

const WEB_STORAGE_KEY = 'campus_study_web_v1';
let cached: StudyStoreApi | null = null;

export function getStudyStore(): StudyStoreApi {
  if (cached) return cached;
  if (usesWebStudyStore()) {
    const ls = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    cached = createMemoryStudyStore(
      ls
        ? {
            load: () => ls.getItem(WEB_STORAGE_KEY),
            save: (s) => ls.setItem(WEB_STORAGE_KEY, s),
          }
        : undefined,
    );
  } else {
    // 动态 require 避免 web 静态导出把 expo-sqlite wasm 打进浏览器首屏
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { openNativeStudyLocalSql } = require('./nativeStudyDb') as {
      openNativeStudyLocalSql: () => any;
    };
    cached = wrapLocalSql(openNativeStudyLocalSql());
  }
  return cached;
}
