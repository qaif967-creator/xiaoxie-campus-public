import { describe, expect, it } from 'vitest';
import {
  READONLY_TIMETABLE_URL,
  buildCredentialCaptureScript,
  buildFillCredentialsScript,
  buildReadonlyFetchScript,
  detectLoginSuccess,
  parseGradesResponse,
  parseKbResponse,
} from '../../src/jwxt/webLoginScripts';

interface FakeInput {
  type: string;
  id: string;
  name: string;
  value: string;
  disabled: boolean;
  readOnly: boolean;
  events: string[];
  style: { display: string; visibility: string; opacity: string };
  getBoundingClientRect: () => { width: number; height: number };
  dispatchEvent: (ev: { type: string }) => boolean;
}

class FakeHTMLInputElement {
  type = '';
  id = '';
  name = '';
  value = '';
  disabled = false;
  readOnly = false;
  events: string[] = [];
  style = { display: 'block', visibility: 'visible', opacity: '1' };
  constructor(type: string, id: string, name: string, width = 120, height = 30) {
    this.type = type;
    this.id = id;
    this.name = name;
    (this as unknown as { _rect: { width: number; height: number } })._rect = { width, height };
  }
  getBoundingClientRect() {
    return (this as unknown as { _rect: { width: number; height: number } })._rect;
  }
  dispatchEvent(ev: { type: string }) {
    this.events.push(ev.type);
    return true;
  }
}

function matches(el: FakeInput, selector: string): boolean {
  if (selector.includes('input[type="password"]')) return el.type === 'password';
  if (selector.includes('input[type="text"]')) return el.type === 'text';
  if (selector.includes('input[type="tel"]')) return el.type === 'tel';
  if (selector.includes('input[type="number"]')) return el.type === 'number';
  if (selector.includes('input:not([type])')) return el.type === '' || el.type === 'text';
  if (selector.startsWith('#')) return el.id === selector.slice(1);
  const nameMatch = /input\[name="([^"]+)"\]/.exec(selector);
  if (nameMatch) return el.name === nameMatch[1];
  return false;
}

describe('webLoginScripts（T-028 教务内嵌登录脚本与解析）', () => {
  it('填充脚本只设置输入框值并派发 input/change，不含 submit/click 且转义安全', () => {
    const studentNo = `2023"';</script>`;
    const password = `p@ss"w\\o\nrd'<>&`;
    const script = buildFillCredentialsScript(studentNo, password);
    expect(script).not.toMatch(/submit|click/i);
    expect(script).not.toContain('</script>');
    expect(script).toContain('\\u003c');

    const account = new FakeHTMLInputElement('text', 'userName', 'username');
    const pwd = new FakeHTMLInputElement('password', 'pwd', 'password');
    const hidden = new FakeHTMLInputElement('text', 'hiddenAcc', 'hidden', 0, 0);
    const inputs = [account, hidden, pwd] as unknown as FakeInput[];
    const fakeWindow = {
      getComputedStyle: (el: FakeInput) => el.style,
      __campusFillResult: null as null | { filledAccount: boolean; filledPassword: boolean },
    };
    const fakeDocument = {
      querySelectorAll: (selector: string) =>
        inputs.filter((el) => matches(el, selector)) as unknown as FakeInput[],
    };
    const runner = new Function(
      'window',
      'document',
      'HTMLInputElement',
      'Event',
      script
    ) as (
      w: typeof fakeWindow,
      d: typeof fakeDocument,
      h: typeof FakeHTMLInputElement,
      e: new (type: string, init?: { bubbles?: boolean }) => { type: string }
    ) => unknown;
    class FakeEvent {
      type: string;
      constructor(type: string) {
        this.type = type;
      }
    }
    runner(fakeWindow, fakeDocument, FakeHTMLInputElement, FakeEvent);

    expect(account.value).toBe(studentNo);
    expect(pwd.value).toBe(password);
    expect(hidden.value).toBe('');
    expect(account.events).toEqual(['input', 'change']);
    expect(pwd.events).toEqual(['input', 'change']);
    expect(fakeWindow.__campusFillResult).toEqual({ filledAccount: true, filledPassword: true });
  });

  it('detectLoginSuccess 仅对已离开登录页的 njwxt 教务业务页返回 true', () => {
    expect(
      detectLoginSuccess('https://njwxt.swupl.edu.cn/jwglxt/xtgl/login_slogin.html?time=1')
    ).toBe(false);
    expect(
      detectLoginSuccess('https://njwxt.swupl.edu.cn/jwglxt/xtgl/index_initMenu.html?jsdm=xs')
    ).toBe(true);
    expect(
      detectLoginSuccess('https://njwxt.swupl.edu.cn/jwglxt/kbcx/xskbcx_cxXskbcxIndex.html')
    ).toBe(true);
    expect(detectLoginSuccess('https://dc.swupl.edu.cn/cas/login?service=x')).toBe(false);
    expect(detectLoginSuccess('https://example.com/jwglxt/xtgl/index_initMenu.html')).toBe(false);
    expect(detectLoginSuccess('https://njwxt.swupl.edu.cn/')).toBe(false);
    expect(detectLoginSuccess('not-a-url')).toBe(false);
  });

  it('parseKbResponse 解析 kbList 为紧凑课程数组，非法输入容错返回 []', () => {
    const raw = JSON.stringify({
      xsxx: { XM: '张三' },
      kbList: [
        {
          kcmc: ' 民法总论 ',
          xm: '李老师',
          xmcdm: 'T001',
          cdmc: '博学楼 301',
          zcd: '1-16周',
          xqjmc: '星期一',
          jcs: '1-2节',
          jc: '1-2',
          xqmc: '渝北校区',
        },
        { kcmc: '', xm: '空课程应跳过' },
        { kcmc: '刑法分论', xmcdm: 'T002', jc: '3-4', xqj: '3', xqmc: '沙坪坝校区' },
      ],
    });
    const courses = parseKbResponse(raw);
    expect(courses).toHaveLength(2);
    expect(courses[0]).toEqual({
      name: '民法总论',
      teacher: '李老师',
      room: '博学楼 301',
      weeks: '1-16周',
      weekday: '星期一',
      sections: '1-2节',
      campus: '渝北校区',
    });
    expect(courses[1]).toEqual({
      name: '刑法分论',
      teacher: 'T002',
      room: '',
      weeks: '',
      weekday: '3',
      sections: '3-4',
      campus: '沙坪坝校区',
    });
    expect(parseKbResponse('not json')).toEqual([]);
    expect(parseKbResponse('{}')).toEqual([]);
    expect(parseKbResponse(JSON.stringify({ kbList: 'bad' }))).toEqual([]);
  });

  it('parseGradesResponse 解析 items 且非法输入返回 []', () => {
    const raw = JSON.stringify({
      items: [
        { kcmc: '法理学', cj: '92', xf: '3', jd: '4.2', zxjxjhh: '2025-2026-1' },
        { courseName: '宪法学', grade: '85', credit: '2', gpa: '3.7', term: '2025-2026-1' },
        { cj: '无课程名跳过' },
      ],
    });
    expect(parseGradesResponse(raw)).toEqual([
      { course: '法理学', grade: '92', credit: '3', gpa: '4.2', term: '2025-2026-1' },
      { course: '宪法学', grade: '85', credit: '2', gpa: '3.7', term: '2025-2026-1' },
    ]);
    expect(parseGradesResponse('oops')).toEqual([]);
    expect(parseGradesResponse('{"items":{}}')).toEqual([]);
  });

  it('只读抓取脚本仅含课表查询 URL 且不含写操作', () => {
    const script = buildReadonlyFetchScript();
    expect(script).toContain(READONLY_TIMETABLE_URL);
    expect((script.match(/fetch\(/g) ?? []).length).toBe(1);
    expect(script).toContain("credentials: 'include'");
    expect(script).toContain("'X-Requested-With': 'XMLHttpRequest'");
    expect(script).toContain('jwxt_timetable_raw');
    expect(script).toContain('jwxt_fetch_error');
    expect(script).not.toMatch(/cxSave|xskbcx_cxSave|method:\s*['"](?:PUT|DELETE|PATCH)|\.submit\(|\.click\(/i);
    expect(READONLY_TIMETABLE_URL).toBe('/jwglxt/kbcx/xskbcx_cxXsKb.html?gnmkdm=N253508');
  });

  it('凭证捕获脚本监听提交与登录点击并只上报 jwxt_credentials', () => {
    const script = buildCredentialCaptureScript();
    expect(script).toContain("document.addEventListener('submit'");
    expect(script).toContain("document.addEventListener('click'");
    expect(script).toContain('jwxt_credentials');
    expect(script).toContain('window.ReactNativeWebView.postMessage');
    expect(script).toContain('__campusCredentialCaptureInstalled');
  });
});
