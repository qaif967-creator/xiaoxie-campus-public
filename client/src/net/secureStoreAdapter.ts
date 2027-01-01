import * as FileSystem from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import type { SecureStorePort } from './byoGateway';

const LARGE_SNAPSHOT_KEYS = new Set<string>(['campus_jwxt_empty_rooms_snapshot']);

function isWeb(): boolean {
  return Platform.OS === 'web';
}

function getLargeSnapshotUri(key: string): string | null {
  const dir = FileSystem.documentDirectory;
  if (!dir) return null;
  const safeName = key.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${dir}${safeName}.json`;
}

function webStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * 本机持久化适配：
 * - Web 预览退回 localStorage；
 * - 大体积快照（如空教室）在原生端写入 FileSystem.documentDirectory JSON 文件，绕开 Android SecureStore 2KB 上限；
 * - 其余小体积凭证走 expo-secure-store（Android Keystore / iOS Keychain）。
 */
export const secureStoreAdapter: SecureStorePort = {
  async getItemAsync(key: string): Promise<string | null> {
    try {
      if (isWeb()) {
        return webStorage()?.getItem(key) ?? null;
      }
      if (LARGE_SNAPSHOT_KEYS.has(key)) {
        const uri = getLargeSnapshotUri(key);
        if (uri) {
          const info = await FileSystem.getInfoAsync(uri);
          if (info.exists) {
            return await FileSystem.readAsStringAsync(uri, {
              encoding: FileSystem.EncodingType.UTF8,
            });
          }
        }
        return await SecureStore.getItemAsync(key);
      }
      return await SecureStore.getItemAsync(key);
    } catch {
      return null;
    }
  },
  async setItemAsync(key: string, value: string): Promise<void> {
    if (isWeb()) {
      webStorage()?.setItem(key, value);
      return;
    }
    if (LARGE_SNAPSHOT_KEYS.has(key)) {
      const uri = getLargeSnapshotUri(key);
      if (uri) {
        await FileSystem.writeAsStringAsync(uri, value, {
          encoding: FileSystem.EncodingType.UTF8,
        });
        return;
      }
    }
    await SecureStore.setItemAsync(key, value);
  },
  async deleteItemAsync(key: string): Promise<void> {
    if (isWeb()) {
      webStorage()?.removeItem(key);
      return;
    }
    if (LARGE_SNAPSHOT_KEYS.has(key)) {
      const uri = getLargeSnapshotUri(key);
      if (uri) {
        await FileSystem.deleteAsync(uri, { idempotent: true });
      }
    }
    await SecureStore.deleteItemAsync(key);
  },
};
