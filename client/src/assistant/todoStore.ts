/**
 * 小獬本地轻量待办存储（100% 留存本机，不上传云端）。
 * 原生端使用 expo-file-system 文档目录 JSON 文件，Web 端使用 localStorage，
 * 避免 expo-secure-store 的单值大小限制，同时支持纯内存适配器供单元测试注入。
 */
export interface UserTodoItem {
  id: string;
  title: string;
  dueText?: string;
  dueAtIso?: string;
  done: boolean;
  createdAtIso: string;
}

export interface TodoStoragePort {
  read(): Promise<string | null>;
  write(raw: string): Promise<void>;
}

const TODO_STORAGE_KEY = 'campus_user_todos_v1';
const TODO_FILE_NAME = 'campus_todos_v1.json';

let todoSeq = 0;

function nextTodoId(): string {
  todoSeq += 1;
  return `todo-${Date.now()}-${todoSeq}`;
}

function createDefaultStorage(): TodoStoragePort {
  return {
    async read(): Promise<string | null> {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          return window.localStorage.getItem(TODO_STORAGE_KEY);
        }
      } catch {
        // 忽略
      }
      try {
        // 动态 require 避免纯 Node 单测加载 Expo 原生模块
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const fs = require('expo-file-system') as typeof import('expo-file-system');
        if (fs?.documentDirectory) {
          const uri = `${fs.documentDirectory}${TODO_FILE_NAME}`;
          const info = await fs.getInfoAsync(uri);
          if (!info.exists) return null;
          return await fs.readAsStringAsync(uri, { encoding: fs.EncodingType.UTF8 });
        }
      } catch {
        // 忽略
      }
      return null;
    },
    async write(raw: string): Promise<void> {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(TODO_STORAGE_KEY, raw);
          return;
        }
      } catch {
        // 忽略
      }
      try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const fs = require('expo-file-system') as typeof import('expo-file-system');
        if (fs?.documentDirectory) {
          const uri = `${fs.documentDirectory}${TODO_FILE_NAME}`;
          await fs.writeAsStringAsync(uri, raw, { encoding: fs.EncodingType.UTF8 });
        }
      } catch {
        // 忽略
      }
    },
  };
}

let activeStorage: TodoStoragePort = createDefaultStorage();

export function setTodoStorageForTests(storage: TodoStoragePort): void {
  activeStorage = storage;
}

export function resetTodoStorageForTests(): void {
  activeStorage = createDefaultStorage();
}

export async function loadTodos(storage: TodoStoragePort = activeStorage): Promise<UserTodoItem[]> {
  try {
    const raw = await storage.read();
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is UserTodoItem =>
          Boolean(x) &&
          typeof x === 'object' &&
          typeof (x as UserTodoItem).id === 'string' &&
          typeof (x as UserTodoItem).title === 'string',
      )
      .map((x) => ({
        id: x.id,
        title: x.title.trim(),
        dueText: typeof x.dueText === 'string' ? x.dueText : undefined,
        dueAtIso: typeof x.dueAtIso === 'string' ? x.dueAtIso : undefined,
        done: Boolean(x.done),
        createdAtIso: typeof x.createdAtIso === 'string' ? x.createdAtIso : new Date().toISOString(),
      }))
      .filter((x) => x.title.length > 0);
  } catch {
    return [];
  }
}

async function saveTodos(items: UserTodoItem[], storage: TodoStoragePort): Promise<void> {
  await storage.write(JSON.stringify(items));
}

export async function addTodo(
  input: { title: string; dueText?: string; dueAtIso?: string },
  storage: TodoStoragePort = activeStorage,
): Promise<UserTodoItem> {
  const title = input.title.trim();
  if (!title) {
    throw new Error('待办内容不能为空');
  }
  const existing = await loadTodos(storage);
  const item: UserTodoItem = {
    id: nextTodoId(),
    title,
    dueText: input.dueText?.trim() || undefined,
    dueAtIso: input.dueAtIso,
    done: false,
    createdAtIso: new Date().toISOString(),
  };
  await saveTodos([item, ...existing], storage);
  return item;
}

export async function toggleTodo(
  id: string,
  storage: TodoStoragePort = activeStorage,
): Promise<UserTodoItem[]> {
  const existing = await loadTodos(storage);
  const next = existing.map((item) => (item.id === id ? { ...item, done: !item.done } : item));
  await saveTodos(next, storage);
  return next;
}

export async function deleteTodo(
  id: string,
  storage: TodoStoragePort = activeStorage,
): Promise<UserTodoItem[]> {
  const existing = await loadTodos(storage);
  const next = existing.filter((item) => item.id !== id);
  await saveTodos(next, storage);
  return next;
}

export interface ParsedTodoIntent {
  title: string;
  dueText?: string;
  dueAtIso?: string;
}

function buildDueDate(base: Date, dayOffset: number, hour: number, minute: number): Date {
  const dt = new Date(base.getFullYear(), base.getMonth(), base.getDate() + dayOffset, hour, minute, 0, 0);
  return dt;
}

/**
 * 从自然语言对话中识别创建待办意图。
 * 支持示例：「提醒我今晚8点交作业」「加个待办：明天交材料」「待办：周五前还书」。
 */
export function parseTodoIntentFromChat(rawText: string, now: Date = new Date()): ParsedTodoIntent | null {
  const text = rawText.trim();
  if (!text) return null;

  let body = '';
  const explicitMatch = text.match(/^(?:帮我|请)?(?:加个?待办|添加待办|记个?待办|新增待办|待办)[：:,\s]*(.+)$/);
  const remindMatch = text.match(/^(?:帮我|请)?(?:提醒我|别忘了|记得提醒我)[：:,\s]*(.+)$/);

  if (explicitMatch) {
    body = explicitMatch[1].trim();
  } else if (remindMatch) {
    body = remindMatch[1].trim();
  } else {
    return null;
  }

  if (!body) return null;

  let dueText: string | undefined;
  let dueAtIso: string | undefined;

  const timePattern = /(今天|今晚|今早|明天|明早|明晚|后天)?\s*(?:(早上|上午|中午|下午|晚上|晚上|今晚|明早|明晚))?\s*(\d{1,2})\s*(?:点|:|：)\s*(半|(\d{1,2})分?)?/;
  const m = body.match(timePattern);
  if (m) {
    const dayWord = m[1] || '';
    const periodWord = m[2] || '';
    let hour = Number(m[3]);
    const minute = m[4] === '半' ? 30 : m[5] ? Number(m[5]) : 0;

    if (
      (/晚|下午/.test(dayWord) || /晚|下午/.test(periodWord)) &&
      hour >= 1 &&
      hour <= 11
    ) {
      hour += 12;
    }
    const dayOffset = dayWord.startsWith('明') ? 1 : dayWord === '后天' ? 2 : 0;
    const dueDt = buildDueDate(now, dayOffset, Math.min(23, hour), Math.min(59, minute));
    dueText = m[0].trim();
    dueAtIso = dueDt.toISOString();
    body = body.replace(m[0], ' ').replace(/^[的于在]\s*/, '').trim();
  } else {
    const simpleDay = body.match(/(今天|今晚|明天|后天|周[一二三四五六日天]前?)/);
    if (simpleDay) {
      dueText = simpleDay[1];
      body = body.replace(simpleDay[0], ' ').trim();
    }
  }

  const cleanTitle = body.replace(/[。！!；;，,]+$/g, '').trim() || rawText.trim();
  return {
    title: cleanTitle,
    dueText,
    dueAtIso,
  };
}
