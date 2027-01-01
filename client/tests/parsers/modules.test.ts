import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseModule } from '../../src/jwxt/parsers';
import {
  BUILTIN_MODULES_SPEC,
  locateMenu,
  queryPathOf,
  specOf,
  type MenuItem,
} from '../../src/jwxt/modulesSpecBuiltin';
import {
  computeRiskHint,
  detectPasswordForm,
  detectShortScript,
  detectSlider,
} from '../../src/jwxt/bridgeProtocol';
import { JWXT_MODULE_KEYS } from '../../src/jwxt/bridgeProtocol';

const FIXTURES = path.resolve(__dirname, '../../../tests/fixtures/jwxt_html');
const readFixture = (name: string): string => fs.readFileSync(path.join(FIXTURES, name), 'utf8');

// 一张正常业务表（表头 + 2 数据行）与一张空表（仅表头）
const NORMAL_TABLE: string[][] = [
  ['学期', '课程代码', '课程名称', '学分', '成绩', '绩点'],
  ['2026-2027-1', '0113510001', '高等数学', '4.0', '88', '3.7'],
  ['2026-2027-1', '0113510002', '大学英语', '2.0', '92', '4.0'],
];
const EMPTY_TABLE: string[][] = [['课程名称', '考试时间', '地点', '座位号']];

describe('jwxt 8 模块解析器与菜单定位', () => {
  it('8 个 module_key 正常表与业务空表解析正确', () => {
    for (const moduleKey of JWXT_MODULE_KEYS) {
      const normal = parseModule(moduleKey, [NORMAL_TABLE], '官方 GPA 3.8');
      expect(normal.ok, `${moduleKey} 正常表应成功`).toBe(true);
      expect(normal.row_count, `${moduleKey} 正常表 2 行`).toBe(2);
      expect(normal.empty).toBe(false);
      expect(normal.parser_id).toBe(specOf(moduleKey).parser_id);

      // 业务空表（仅表头无数据行）是正常成功，不算失败不算风控（AC-07）
      const empty = parseModule(moduleKey, [EMPTY_TABLE]);
      expect(empty.ok, `${moduleKey} 空表应判成功`).toBe(true);
      expect(empty.row_count).toBe(0);
      expect(empty.empty).toBe(true);

      // 完全无表也是空态成功
      const noTable = parseModule(moduleKey, []);
      expect(noTable.ok).toBe(true);
      expect(noTable.empty).toBe(true);
    }

    // grades 正常表按表头映射 records
    const grades = parseModule('grades', [NORMAL_TABLE]);
    expect(grades.records[0]['课程名称']).toBe('高等数学');
    expect(grades.records[0]['成绩']).toBe('88');
    expect(grades.records[1]['课程名称']).toBe('大学英语');

    // xsxyqk 合并多分区表并透传 pre_text 摘要
    const xsxyqk = parseModule('xsxyqk', [NORMAL_TABLE, EMPTY_TABLE], '官方全程 GPA 3.8');
    expect(xsxyqk.row_count).toBe(2);
    expect(xsxyqk.pre_text).toContain('官方全程 GPA');
  });

  it('同名菜单按 gnmkdm 与 path 双键定位不混淆', () => {
    // 同名菜单「学生成绩查询」但 gnmkdm/path 不同（含误配陷阱 N253520）
    const items: MenuItem[] = [
      { gnmkdm: 'N305005', menu_name: '学生成绩查询', entry_path: '/cjcx/cjcx_cxDgXscj.html' },
      { gnmkdm: 'N253520', menu_name: '学生成绩查询', entry_path: '/cjcx/cjcx_cxOther.html' },
    ];
    const hit = locateMenu(items, 'N305005', '/cjcx/cjcx_cxDgXscj.html');
    expect(hit?.gnmkdm).toBe('N305005');

    // gnmkdm 对但 path 错 → 不命中
    expect(locateMenu(items, 'N305005', '/cjcx/cjcx_cxOther.html')).toBeNull();
    // path 对但 gnmkdm 错 → 不命中
    expect(locateMenu(items, 'N253520', '/cjcx/cjcx_cxDgXscj.html')).toBeNull();
    // 仅菜单名相同不构成命中
    expect(locateMenu(items, 'N999999', '/cjcx/cjcx_cxDgXscj.html')).toBeNull();

    // 内置基线 query_path 恒等于 '/jwglxt' + entry_path，8 模块齐全
    expect(BUILTIN_MODULES_SPEC.length).toBe(8);
    for (const spec of BUILTIN_MODULES_SPEC) {
      expect(queryPathOf(spec)).toBe(`/jwglxt${spec.entry_path}`);
      expect(spec.mode).toBe('query_readonly');
    }
    expect(queryPathOf(specOf('grades'))).toBe('/jwglxt/cjcx/cjcx_cxDgXscj.html');
    expect(specOf('notices').gnmkdm).toBe('');
  });

  it('密码表单与 412 挑战页精确识别', () => {
    const passwordHtml = readFixture('password_form.html');
    const gradesHtml = readFixture('grades_normal.html');
    const challengeHtml = readFixture('challenge_412.html');
    const sliderHtml = readFixture('slider.html');
    const casCaptchaHtml = readFixture('cas_login_captcha.html');

    // 密码框：只判存在
    expect(detectPasswordForm(passwordHtml)).toBe(true);
    expect(detectPasswordForm(gradesHtml)).toBe(false);

    // 412/瑞数短脚本挑战：200/412 + <500 字 + script 特征 + 0 业务表
    expect(detectShortScript(challengeHtml, 412, 0)).toBe(true);
    expect(detectShortScript(challengeHtml, 200, 0)).toBe(true);
    expect(detectShortScript(gradesHtml, 200, 1)).toBe(false);
    expect(detectShortScript(challengeHtml, 500, 0)).toBe(false);

    // 滑块挑战 vs 普通验证码框（AC-07 严格区分）
    expect(detectSlider(sliderHtml)).toBe(true);
    expect(detectSlider(casCaptchaHtml)).toBe(false);

    // risk_hint 优先级：密码框 > 离站 > 412 > 滑块 > 403/429
    expect(computeRiskHint({ is_password_form: true, final_url: '', http_status: 200, is_short_script: false, has_slider: false })).toBe('password_form');
    expect(computeRiskHint({ is_password_form: false, final_url: '', http_status: 412, is_short_script: false, has_slider: false })).toBe('ruishu_412');
    expect(computeRiskHint({ is_password_form: false, final_url: '', http_status: 200, is_short_script: false, has_slider: true })).toBe('slider');
    expect(computeRiskHint({ is_password_form: false, final_url: 'https://dc.swupl.edu.cn/cas/login', http_status: 200, is_short_script: false, has_slider: false })).toBe('offsite_redirect');
  });
});