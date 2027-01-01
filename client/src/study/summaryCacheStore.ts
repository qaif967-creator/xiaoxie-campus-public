/**
 * 学习资料 AI 总结本地缓存（100% 留存本机，避免重复消耗 Token，秒开上次总结）。
 */
export interface CachedDocSummary {
  docId: number;
  title: string;
  summary: string;
  updatedAtIso: string;
}

export interface SummaryCacheStoragePort {
  read(): Promise<string | null>;
  write(raw: string): Promise<void>;
}

const SUMMARY_STORAGE_KEY = 'campus_study_summaries_v1';
const SUMMARY_FILE_NAME = 'campus_study_summaries_v1.json';

function createDefaultStorage(): SummaryCacheStoragePort {
  return {
    async read(): Promise<string | null> {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          return window.localStorage.getItem(SUMMARY_STORAGE_KEY);
        }
      } catch {
        // ignore
      }
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const fs = require('expo-file-system') as typeof import('expo-file-system');
        if (fs?.documentDirectory) {
          const uri = `${fs.documentDirectory}${SUMMARY_FILE_NAME}`;
          const info = await fs.getInfoAsync(uri);
          if (!info.exists) return null;
          return await fs.readAsStringAsync(uri, { encoding: fs.EncodingType.UTF8 });
        }
      } catch {
        // ignore
      }
      return null;
    },
    async write(raw: string): Promise<void> {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(SUMMARY_STORAGE_KEY, raw);
          return;
        }
      } catch {
        // ignore
      }
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const fs = require('expo-file-system') as typeof import('expo-file-system');
        if (fs?.documentDirectory) {
          const uri = `${fs.documentDirectory}${SUMMARY_FILE_NAME}`;
          await fs.writeAsStringAsync(uri, raw, { encoding: fs.EncodingType.UTF8 });
        }
      } catch {
        // ignore
      }
    },
  };
}

let activeStorage: SummaryCacheStoragePort = createDefaultStorage();

export function setSummaryCacheStorageForTests(storage: SummaryCacheStoragePort): void {
  activeStorage = storage;
}

export function resetSummaryCacheStorageForTests(): void {
  activeStorage = createDefaultStorage();
}

async function readMap(
  storage: SummaryCacheStoragePort = activeStorage,
): Promise<Record<string, CachedDocSummary>> {
  try {
    const raw = await storage.read();
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, CachedDocSummary>;
  } catch {
    return {};
  }
}

export async function getCachedDocSummary(
  docId: number,
  storage: SummaryCacheStoragePort = activeStorage,
): Promise<CachedDocSummary | null> {
  const map = await readMap(storage);
  return map[String(docId)] ?? null;
}

export async function saveCachedDocSummary(
  entry: CachedDocSummary,
  storage: SummaryCacheStoragePort = activeStorage,
): Promise<void> {
  const map = await readMap(storage);
  map[String(entry.docId)] = entry;
  await storage.write(JSON.stringify(map));
}

export async function deleteCachedDocSummary(
  docId: number,
  storage: SummaryCacheStoragePort = activeStorage,
): Promise<void> {
  const map = await readMap(storage);
  if (String(docId) in map) {
    delete map[String(docId)];
    await storage.write(JSON.stringify(map));
  }
}
