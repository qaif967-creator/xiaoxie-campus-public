/**
 * 本地密码自动填充开关（T-015 / RISK-22、R-20，PRD 05 §4.6.4）。
 *
 * 开关默认 off；关闭开关严格「先删密码安全区后置 enabled=0」（安全方向，绝不出现开关已关但密码还在）；
 * 开开关本身不索要密码不发网络；仅 enabled=1 且用户勾选记住时才存密码。密码只存 SecureStore，绝不进 SQLite。
 */
import type { DbPort, SecureStorePort } from './wipePersonalData';

export const PW_KEY = 'campus_jwxt_password';
export const NO_KEY = 'campus_jwxt_student_no';

export async function clearJwxtPassword(secureStore: SecureStorePort): Promise<void> {
  await secureStore.deleteItemAsync(PW_KEY);
  await secureStore.deleteItemAsync(NO_KEY);
}

export function getPasswordFillOptin(db: DbPort): boolean {
  db.run(`INSERT OR IGNORE INTO local_credentials_optin(id, enabled) VALUES (1, 0)`);
  const rows = db.all<{ enabled: number }>(`SELECT enabled FROM local_credentials_optin WHERE id = 1`);
  return rows.length > 0 && rows[0].enabled === 1;
}

export async function setPasswordFillOptin(
  db: DbPort,
  secureStore: SecureStorePort,
  enabled: boolean
): Promise<void> {
  if (!enabled) {
    // 先删密码后翻开关：即使中途闪退也只会出现「开关还开但密码已没」（安全方向）
    await clearJwxtPassword(secureStore);
    db.run(`UPDATE local_credentials_optin SET enabled = 0, updated_at = datetime('now') WHERE id = 1`);
  } else {
    db.run(`INSERT OR IGNORE INTO local_credentials_optin(id, enabled) VALUES (1, 0)`);
    db.run(`UPDATE local_credentials_optin SET enabled = 1, updated_at = datetime('now') WHERE id = 1`);
  }
}

export async function saveJwxtPasswordIfOptin(
  db: DbPort,
  secureStore: SecureStorePort,
  password: string,
  studentNo: string
): Promise<boolean> {
  if (!getPasswordFillOptin(db)) return false;
  await secureStore.setItemAsync(PW_KEY, password);
  await secureStore.setItemAsync(NO_KEY, studentNo);
  return true;
}

/** 冷启动兜底：开关 off 但安全区残留密码 → 静默删除。 */
export async function cleanupPasswordIfOptinOff(db: DbPort, secureStore: SecureStorePort): Promise<void> {
  if (!getPasswordFillOptin(db)) {
    const pw = await secureStore.getItemAsync(PW_KEY);
    const no = await secureStore.getItemAsync(NO_KEY);
    if (pw !== null || no !== null) await clearJwxtPassword(secureStore);
  }
}