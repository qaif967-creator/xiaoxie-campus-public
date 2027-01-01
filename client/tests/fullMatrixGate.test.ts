import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO = path.resolve(__dirname, '../..');
const PY = process.env.CAMPUS_PYTHON || 'D:\\Projects\\apps\\campus-agent-qa\\venv-cloud\\Scripts\\python.exe';
const VERIFY_PRD = 'C:\\Users\\<user>\\.config\\opencode\\skills\\prd-writer\\scripts\\verify_prd.py';
const VERIFY_TASKS = 'C:\\Users\\<user>\\.config\\opencode\\skills\\task-runner\\scripts\\verify_tasks.py';

function runPy(script: string, args: string[]): { code: number; out: string } {
  try {
    const out = execFileSync(PY, [script, ...args], {
      cwd: REPO, encoding: 'utf8', timeout: 180000,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    });
    return { code: 0, out };
  } catch (e: any) {
    return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

describe('全模块自动化矩阵门禁（AC-24 / R-24）', () => {
  it('PRD 与任务账本全量校验输出 RESULT PASS', () => {
    const prd = runPy(VERIFY_PRD, [path.join(REPO, 'docs/prd'), '--repo-root', REPO]);
    expect(prd.code, prd.out).toBe(0);
    expect(prd.out).toContain('RESULT: PASS');

    const tasks = runPy(VERIFY_TASKS, [path.join(REPO, 'docs/tasks'), '--repo-root', REPO]);
    expect(tasks.code, tasks.out).toBe(0);
    expect(tasks.out).toContain('RESULT: PASS');
  });

  it('所有 16 模块域与 9 工具均有真实测试覆盖', () => {
    const matrix = JSON.parse(fs.readFileSync(path.join(REPO, 'docs/tasks/test_matrix.json'), 'utf8'));
    const ledger = JSON.parse(fs.readFileSync(path.join(REPO, 'docs/tasks/task_state.json'), 'utf8'));
    const manifest = JSON.parse(fs.readFileSync(path.join(REPO, 'docs/prd/00_manifest.json'), 'utf8'));
    const byId = new Map<string, any>(ledger.tasks.map((t: any) => [t.id, t]));

    // 16 模块域，每域映射的任务都有已注册且文件真实存在的自动化测试
    expect(matrix.domains.length).toBe(16);
    for (const domain of matrix.domains) {
      expect(domain.task_ids.length, `${domain.id} 应映射任务`).toBeGreaterThan(0);
      for (const tid of domain.task_ids) {
        const task = byId.get(tid);
        expect(task, `${domain.id} 映射任务 ${tid} 应存在`).toBeTruthy();
        expect(task.test_cases.length, `${tid} 应有登记测试`).toBeGreaterThan(0);
        for (const tc of task.test_cases) {
          expect(fs.existsSync(path.join(REPO, tc.file)), `${tid} 测试文件 ${tc.file} 应存在`).toBe(true);
          expect(tc.names.length).toBeGreaterThan(0);
        }
      }
    }

    // 9 工具白名单与 manifest 完全相等，且 registry 测试真实覆盖
    const toolNames: string[] = manifest.enums.tool_names;
    expect(toolNames.length).toBe(9);
    const registry = fs.readFileSync(path.join(REPO, 'client/src/tools/registry.ts'), 'utf8');
    for (const name of toolNames) {
      expect(registry, `registry 应含工具 ${name}`).toContain(name);
    }
    const registryTest = path.join(REPO, 'client/tests/tools/registry.test.ts');
    expect(fs.existsSync(registryTest)).toBe(true);
    expect(fs.readFileSync(registryTest, 'utf8')).toContain('manifest');
  });
});