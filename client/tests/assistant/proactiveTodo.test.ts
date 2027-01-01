import { beforeEach, describe, expect, it } from 'vitest';
import {
  addTodo,
  deleteTodo,
  loadTodos,
  parseTodoIntentFromChat,
  resetTodoStorageForTests,
  setTodoStorageForTests,
  toggleTodo,
} from '../../src/assistant/todoStore';
import { buildProactiveBriefing } from '../../src/assistant/proactiveFeed';

describe('小獬轻量待办与主动推送聚合（v1.8.0）', () => {
  let mem: string | null = null;

  beforeEach(() => {
    mem = null;
    setTodoStorageForTests({
      read: async () => mem,
      write: async (raw) => {
        mem = raw;
      },
    });
  });

  it('待办增删勾持久化到注入存储', async () => {
    const a = await addTodo({ title: '交法理学作业', dueText: '今晚8点' });
    const list1 = await loadTodos();
    expect(list1).toHaveLength(1);
    expect(list1[0].done).toBe(false);
    expect(list1[0].title).toBe('交法理学作业');

    const list2 = await toggleTodo(a.id);
    expect(list2[0].done).toBe(true);

    const list3 = await deleteTodo(a.id);
    expect(list3).toHaveLength(0);
    resetTodoStorageForTests();
  });

  it('自然语言对话识别提醒我与待办指令', () => {
    const now = new Date(2026, 11, 29, 9, 0, 0);
    const p1 = parseTodoIntentFromChat('提醒我今晚8点交作业', now);
    expect(p1).not.toBeNull();
    expect(p1!.title).toContain('交作业');
    expect(p1!.dueText).toContain('8点');
    expect(p1!.dueAtIso).toBeDefined();
    const dt = new Date(p1!.dueAtIso!);
    expect(dt.getHours()).toBe(20);
    expect(dt.getMinutes()).toBe(0);

    const p2 = parseTodoIntentFromChat('加个待办：明天交材料', now);
    expect(p2?.title).toBe('交材料');
    expect(p2?.dueText).toBe('明天');

    expect(parseTodoIntentFromChat('我这周有哪些课', now)).toBeNull();
  });

  it('buildProactiveBriefing 归集待办、考试与未读通知计数', async () => {
    const t = await addTodo({ title: '背重点' });
    const b1 = buildProactiveBriefing([t], [], '2026-12-29');
    expect(b1.todos).toHaveLength(1);
    expect(b1.newMessages.length).toBeGreaterThan(0);
    expect(b1.unreadCount).toBe(b1.newMessages.length);
    expect(b1.upcoming.length).toBeGreaterThan(0);

    const b2 = buildProactiveBriefing(
      [t],
      b1.newMessages.map((m) => m.title),
      '2026-12-29',
    );
    expect(b2.unreadCount).toBe(0);
  });
});
