/**
 * 小獬本地聊天记录持久化（100% 留存本机，不上传云端）。
 * 原生端使用 expo-file-system 文档目录 JSON 文件，Web 端使用 localStorage，
 * 退出或重启 App 后完整恢复对话记录与多轮上下文。
 */
import type { ChatHistoryItem } from './assistantBrain';
import type { AssistantCard } from './localAnswer';

export interface PersistedChatMsg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  card?: AssistantCard;
  source?: string;
  createdAtIso?: string;
}

export interface ChatHistoryStoragePort {
  read(): Promise<string | null>;
  write(raw: string): Promise<void>;
}

const CHAT_STORAGE_KEY = 'campus_chat_history_v1';
const CHAT_FILE_NAME = 'campus_chat_history_v1.json';
export const MAX_STORED_CHAT_MESSAGES = 60;

function createDefaultStorage(): ChatHistoryStoragePort {
  return {
    async read(): Promise<string | null> {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          return window.localStorage.getItem(CHAT_STORAGE_KEY);
        }
      } catch {
        // ignore
      }
      try {
        // 动态 require 避免纯 Node 单测加载 Expo 原生模块
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const fs = require('expo-file-system') as typeof import('expo-file-system');
        if (fs?.documentDirectory) {
          const uri = `${fs.documentDirectory}${CHAT_FILE_NAME}`;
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
          window.localStorage.setItem(CHAT_STORAGE_KEY, raw);
          return;
        }
      } catch {
        // ignore
      }
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const fs = require('expo-file-system') as typeof import('expo-file-system');
        if (fs?.documentDirectory) {
          const uri = `${fs.documentDirectory}${CHAT_FILE_NAME}`;
          await fs.writeAsStringAsync(uri, raw, { encoding: fs.EncodingType.UTF8 });
        }
      } catch {
        // ignore
      }
    },
  };
}

let activeStorage: ChatHistoryStoragePort = createDefaultStorage();

export function setChatHistoryStorageForTests(storage: ChatHistoryStoragePort): void {
  activeStorage = storage;
}

export function resetChatHistoryStorageForTests(): void {
  activeStorage = createDefaultStorage();
}

export async function loadChatHistory(
  storage: ChatHistoryStoragePort = activeStorage,
): Promise<PersistedChatMsg[]> {
  try {
    const raw = await storage.read();
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (m): m is PersistedChatMsg =>
          Boolean(m) &&
          typeof m === 'object' &&
          typeof (m as PersistedChatMsg).id === 'string' &&
          ((m as PersistedChatMsg).role === 'user' || (m as PersistedChatMsg).role === 'assistant') &&
          typeof (m as PersistedChatMsg).text === 'string',
      )
      .slice(-MAX_STORED_CHAT_MESSAGES);
  } catch {
    return [];
  }
}

export async function saveChatHistory(
  messages: Array<PersistedChatMsg & { pending?: boolean }>,
  storage: ChatHistoryStoragePort = activeStorage,
): Promise<void> {
  const clean: PersistedChatMsg[] = messages
    .filter((m) => !m.pending && (m.text.trim().length > 0 || Boolean(m.card)))
    .slice(-MAX_STORED_CHAT_MESSAGES)
    .map((m) => ({
      id: m.id,
      role: m.role,
      text: m.text.slice(0, 6000),
      ...(m.card ? { card: m.card } : {}),
      ...(m.source ? { source: m.source } : {}),
      createdAtIso: m.createdAtIso ?? new Date().toISOString(),
    }));
  await storage.write(JSON.stringify(clean));
}

export async function clearChatHistory(
  storage: ChatHistoryStoragePort = activeStorage,
): Promise<void> {
  await storage.write('[]');
}

/**
 * 提取最近 N 轮（默认 10 轮 = 20 条消息）作为多轮上下文传给大模型，
 * 自动跳过空消息和进行中的占位气泡。
 */
export function buildMultiTurnHistory(
  messages: Array<{ role: 'user' | 'assistant'; text: string; pending?: boolean }>,
  maxTurns = 10,
): ChatHistoryItem[] {
  const maxMsgs = Math.max(2, maxTurns * 2);
  return messages
    .filter((m) => !m.pending && m.text.trim().length > 0)
    .slice(-maxMsgs)
    .map((m) => ({
      role: m.role,
      content: m.text.trim().slice(0, 1200),
    }));
}
