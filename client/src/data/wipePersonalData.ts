/**
 * 一键清除个人数据（T-015 / R-20、AC-20，PRD 05 §4.6.5）。
 *
 * 确认词必须精确「清除」；17 张个人表清零、公开缓存默认保留；pending_wipe 步骤日志断点续跑；
 * VACUUM 压缩消除空闲页残留密码明文字节。注入 db/secureStore 端口，可用 node:sqlite 真库测试。
 */
import { PERSONAL_WIPE_TABLES } from '../db/schema';

export interface DbPort {
  exec(sql: string): void;
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): T[];
  run(sql: string, params?: unknown[]): void;
}

export interface SecureStorePort {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

export interface WipeOpts {
  confirmText: string;
  alsoUnbindCloud?: boolean;
  alsoClearPublicCache?: boolean;
}

export interface WipeResult {
  ok: boolean;
  completedSteps: string[];
  error_message?: string;
}

export const WIPE_CONFIRM_WORD = '清除';

const META_PERSONAL_KEYS = [
  'active_student_id', 'first_baseline_done', 'last_sync_at', 'last_full_success_at',
  'last_manual_batch_started_at', 'cooldown_until', 'risk_cooldown_until', 'need_login_at',
  'risk_queue_paused', 'risk_event_log', 'active_crawl_task', 'adapter_reject_reason',
  'quota_used_today', 'notification_permission_denied', 'sync_daily_counter',
];

let wipeRunning = false;

export function isWipeRunning(): boolean {
  return wipeRunning;
}

/** 17 张个人表清空断言清单（与 PRD §4.6.5 精确一致）。 */
export const WIPE_ASSERT_TABLES = PERSONAL_WIPE_TABLES;

export async function wipePersonalData(
  db: DbPort,
  secureStore: SecureStorePort,
  opts: WipeOpts
): Promise<WipeResult> {
  // 确认门禁：非精确「清除」直接拒绝，0 行被删
  if (opts.confirmText !== WIPE_CONFIRM_WORD) {
    return { ok: false, completedSteps: [], error_message: '请输入「清除」二字以确认' };
  }
  if (wipeRunning) {
    return { ok: false, completedSteps: [], error_message: '正在清除中，请勿重复操作' };
  }
  wipeRunning = true;
  const done: string[] = [];
  try {
    db.exec(`INSERT OR REPLACE INTO meta_kv(key, value, updated_at) VALUES ('pending_wipe', '{"in_progress":true,"done_steps":[]}', datetime('now'))`);

    // step_01_keystore_cookie：删密码安全区（绝不向教务发登出请求）
    await secureStore.deleteItemAsync('campus_jwxt_password');
    await secureStore.deleteItemAsync('campus_jwxt_student_no');
    done.push('step_01_keystore_cookie');

    // step_02_personal_baseline：12 张基线个人表（外键安全顺序）
    db.exec(`BEGIN IMMEDIATE;
      DELETE FROM personal_todo_status; DELETE FROM sync_logs; DELETE FROM sources;
      DELETE FROM sessions; DELETE FROM courses; DELETE FROM grades;
      DELETE FROM plan_courses; DELETE FROM student_facts; DELETE FROM exams;
      DELETE FROM ddl_items; DELETE FROM grad_requirements; DELETE FROM students;
      COMMIT;`);
    done.push('step_02_personal_baseline');

    // step_03_local_extra_and_notices：5 张新增个人表 + 非 cloud_kb 通知 + 重置密码开关
    db.exec(`BEGIN IMMEDIATE;
      DELETE FROM jwxt_module_status; DELETE FROM sync_diff_events; DELETE FROM biz_status_items;
      DELETE FROM chat_messages; DELETE FROM chat_conversations;
      DELETE FROM notices WHERE source != 'cloud_kb';
      UPDATE local_credentials_optin SET enabled = 0, updated_at = datetime('now') WHERE id = 1;
      COMMIT;`);
    done.push('step_03_local_extra_and_notices');

    // step_04_optional_cache_and_unbind：默认保留公开缓存与 device_token
    if (opts.alsoClearPublicCache === true) {
      db.exec(`BEGIN IMMEDIATE;
        DELETE FROM doc_fts; DELETE FROM doc_chunks; DELETE FROM documents;
        DELETE FROM notices; DELETE FROM campus_services; DELETE FROM time_windows; DELETE FROM calendar_events;
        COMMIT;`);
      db.run(`INSERT OR REPLACE INTO meta_kv(key, value) VALUES ('public_kb_version', '0')`);
    }
    const placeholders = META_PERSONAL_KEYS.map(() => '?').join(',');
    db.run(`DELETE FROM meta_kv WHERE key IN (${placeholders})`, META_PERSONAL_KEYS);
    if (opts.alsoUnbindCloud === true) {
      await secureStore.deleteItemAsync('campus_device_token');
      db.run(`INSERT OR REPLACE INTO meta_kv(key, value) VALUES ('auth_state', 'anonymous')`);
    }
    done.push('step_04_optional_cache_and_unbind');

    // step_05_vacuum_finalize：WAL 归并 + 无事务 VACUUM + 清 pending_wipe
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    db.exec('VACUUM;');
    db.exec(`DELETE FROM meta_kv WHERE key = 'pending_wipe';`);
    done.push('step_05_vacuum_finalize');

    return { ok: true, completedSteps: done };
  } catch (e) {
    return { ok: false, completedSteps: done, error_message: '部分数据已清除，重启 App 将自动完成剩余清理' };
  } finally {
    wipeRunning = false;
  }
}

/** 冷启动续跑：pending_wipe 存在且 in_progress 时重做未完成步骤（幂等）。 */
export async function resumePendingWipeIfNeeded(
  db: DbPort,
  secureStore: SecureStorePort
): Promise<boolean> {
  const rows = db.all<{ value: string }>(`SELECT value FROM meta_kv WHERE key = 'pending_wipe'`);
  if (rows.length === 0) return false;
  try {
    const state = JSON.parse(rows[0].value);
    if (!state.in_progress) return false;
  } catch {
    return false;
  }
  // 幂等重做整轮（确认词已由首次入口校验，续跑用已记录的授权）
  const res = await wipePersonalData(db, secureStore, { confirmText: WIPE_CONFIRM_WORD });
  return res.ok;
}