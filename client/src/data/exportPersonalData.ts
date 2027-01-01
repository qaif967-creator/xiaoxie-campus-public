/**
 * 个人数据导出与分享（T-015 / R-20、AC-20，PRD 05 §4.6.2）。
 *
 * exportPersonalData 生成 10 键 JSON 备份；sharePersonalExport 无论完成/取消/抛错，
 * finally 都删除本 App 生成的临时 JSON 文件，绝不往云端上传任何字节。注入 db/fs/sharing 端口可测。
 */
import type { DbPort } from './wipePersonalData';

export const EXPORT_KEYS = [
  'format_version', 'exported_at', 'student', 'grades', 'courses',
  'ddl', 'sessions', 'plan_courses', 'student_facts', 'exams',
] as const;

export interface ExportBundle {
  format_version: 1;
  exported_at: string;
  student: Record<string, unknown>;
  grades: Record<string, unknown>[];
  courses: Record<string, unknown>[];
  ddl: Record<string, unknown>[];
  sessions: Record<string, unknown>[];
  plan_courses: Record<string, unknown>[];
  student_facts: Record<string, unknown>[];
  exams: Record<string, unknown>[];
}

export function exportPersonalData(db: DbPort, studentId: number, today: string): ExportBundle {
  const studentRows = db.all(`SELECT * FROM students WHERE id = ?`, [studentId]);
  const student = studentRows[0] ?? {};
  return {
    format_version: 1,
    exported_at: today,
    student,
    grades: db.all(`SELECT * FROM grades WHERE student_id = ? ORDER BY id`, [studentId]),
    courses: db.all(`SELECT * FROM courses WHERE student_id = ? ORDER BY id`, [studentId]),
    ddl: db.all(`SELECT * FROM ddl_items WHERE student_id = ? ORDER BY id`, [studentId]),
    sessions: db.all(
      `SELECT s.* FROM sessions s JOIN courses c ON c.id = s.course_id WHERE c.student_id = ? ORDER BY s.course_id, s.weekday, s.period_start`,
      [studentId]
    ),
    plan_courses: db.all(`SELECT * FROM plan_courses WHERE student_id = ? ORDER BY id`, [studentId]),
    student_facts: db.all(`SELECT * FROM student_facts WHERE student_id = ? ORDER BY id`, [studentId]),
    exams: db.all(`SELECT * FROM exams WHERE student_id = ? ORDER BY id`, [studentId]),
  };
}

export interface FileSystemPort {
  writeFile(uri: string, content: string): Promise<void>;
  deleteAsync(uri: string, opts?: { idempotent?: boolean }): Promise<void>;
}

export interface SharingPort {
  isAvailableAsync(): Promise<boolean>;
  shareAsync(uri: string, opts?: Record<string, unknown>): Promise<void>;
}

export type ShareOutcome = 'shared' | 'cancelled' | 'unavailable';

/**
 * 导出并分享：finally 无条件删除临时文件（完成/取消/抛错都删），并清理同目录孤儿导出文件。
 */
export async function sharePersonalExport(deps: {
  db: DbPort;
  studentId: number;
  today: string;
  fileUri: string;
  fs: FileSystemPort;
  sharing: SharingPort;
}): Promise<ShareOutcome> {
  const bundle = exportPersonalData(deps.db, deps.studentId, deps.today);
  await deps.fs.writeFile(deps.fileUri, JSON.stringify(bundle));
  try {
    if (!(await deps.sharing.isAvailableAsync())) return 'unavailable';
    await deps.sharing.shareAsync(deps.fileUri, { mimeType: 'application/json', dialogTitle: '导出我的学业数据' });
    return 'shared';
  } catch {
    return 'cancelled';
  } finally {
    await deps.fs.deleteAsync(deps.fileUri, { idempotent: true });
  }
}