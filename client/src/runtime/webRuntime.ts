/**
 * 统一运行时判定（跨端存取的唯一判据）。
 *
 * 踩过的坑：React Native / Hermes 里 `window` 也是全局别名（react-native 会挂 `globalThis.window`），
 * 所以 `typeof window !== 'undefined'` 在安卓上同样为真，会把原生端误判成浏览器：
 * 结果本地 SQLite 从不打开、导入的学习资料只留在内存里，杀掉 App 全部丢失。
 * 判定顺序必须是「先排除 ReactNative，再看浏览器全局」。
 */
function reactNativeProduct(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    (navigator as { product?: string }).product === 'ReactNative'
  );
}

/** 是否为 React Native 原生端（Android / iOS） */
export function isReactNativeRuntime(): boolean {
  return reactNativeProduct();
}

/** 是否为真正的浏览器运行时（Expo Web / 静态导出） */
export function isWebRuntime(): boolean {
  if (reactNativeProduct()) return false;
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}
