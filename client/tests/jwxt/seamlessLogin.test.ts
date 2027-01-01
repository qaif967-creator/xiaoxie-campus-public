import { describe, expect, it } from 'vitest';
import {
  READONLY_GRADES_URL,
  buildReadonlyGradesFetchScript,
  buildSeamlessAutoLoginScript,
} from '../../src/jwxt/webLoginScripts';
import {
  applyJwxtGradesSnapshot,
  getGradesSummaryForPrompt,
  resetJwxtSnapshotsForTests,
} from '../../src/data/campusData';

interface FakeEl {
  type: string;
  id: string;
  name: string;
  value: string;
  disabled: boolean;
  readOnly: boolean;
  textContent: string;
  clicked: boolean;
  style: { display: string; visibility: string; opacity: string };
  getBoundingClientRect: () => { width: number; height: number };
  dispatchEvent: (e: { type: string }) => boolean;
  click: () => void;
}

class FakeHTMLInputElement {
  type = '';
  id = '';
  name = '';
  value = '';
  disabled = false;
  readOnly = false;
  textContent = '';
  clicked = false;
  style = { display: 'block', visibility: 'visible', opacity: '1' };
  constructor(type: string, id: string, name: string, textContent = '') {
    this.type = type;
    this.id = id;
    this.name = name;
    this.textContent = textContent;
  }
  getBoundingClientRect() {
    return { width: 120, height: 32 };
  }
  dispatchEvent() {
    return true;
  }
  click() {
    this.clicked = true;
  }
}

function runScript(script: string, elements: FakeEl[], queryMap: Record<string, FakeEl[]>) {
  const messages: Array<Record<string, unknown>> = [];
  const fakeWindow = {
    getComputedStyle: (el: FakeEl) => el.style,
    ReactNativeWebView: {
      postMessage: (data: string) => messages.push(JSON.parse(data)),
    },
    __campusAutoLoginResult: null as Record<string, unknown> | null,
  };
  const fakeDocument = {
    querySelectorAll: (sel: string) => queryMap[sel] ?? [],
    querySelector: (sel: string) => {
      if (sel.includes('#dl')) {
        return elements.find((e) => e.id === 'dl') ?? null;
      }
      return null;
    },
  };
  class FakeEvent {
    type: string;
    constructor(type: string) {
      this.type = type;
    }
  }
  const fn = new Function('window', 'document', 'HTMLInputElement', 'Event', script);
  fn(fakeWindow, fakeDocument, FakeHTMLInputElement, FakeEvent);
  return { messages, result: fakeWindow.__campusAutoLoginResult };
}

describe('教务无感重登与成绩只读回流（v1.8.0）', () => {
  it('检测到验证码或滑块时只填账密、绝不自动提交', () => {
    const acc = new FakeHTMLInputElement('text', 'userName', 'username');
    const pwd = new FakeHTMLInputElement('password', 'pwd', 'password');
    const btn = new FakeHTMLInputElement('submit', 'dl', 'dl', '登录');
    const captcha = new FakeHTMLInputElement('text', 'yzm', 'yzm');
    const script = buildSeamlessAutoLoginScript('20230001', 'secret!');
    const { messages, result } = runScript(script, [acc, pwd, btn, captcha], {
      'input[type="password"]': [pwd],
      '#userName': [acc],
      '#yzm': [captcha],
    });
    expect(acc.value).toBe('20230001');
    expect(pwd.value).toBe('secret!');
    expect(btn.clicked).toBe(false);
    expect(result).toEqual({ status: 'challenge_detected', submitted: false });
    expect(messages).toContainEqual({ type: 'jwxt_challenge_detected' });
  });

  it('无验证码/滑块时自动填账密并点击登录', () => {
    const acc = new FakeHTMLInputElement('text', 'userName', 'username');
    const pwd = new FakeHTMLInputElement('password', 'pwd', 'password');
    const btn = new FakeHTMLInputElement('submit', 'dl', 'dl', '登录');
    const script = buildSeamlessAutoLoginScript('20230001', 'secret!');
    const { messages, result } = runScript(script, [acc, pwd, btn], {
      'input[type="password"]': [pwd],
      '#userName': [acc],
    });
    expect(acc.value).toBe('20230001');
    expect(pwd.value).toBe('secret!');
    expect(btn.clicked).toBe(true);
    expect(result).toEqual({ status: 'submitted', submitted: true });
    expect(messages).toContainEqual({ type: 'jwxt_auto_login_submitted' });
  });

  it('成绩只读脚本与快照回流摘要', () => {
    const script = buildReadonlyGradesFetchScript();
    expect(script).toContain(READONLY_GRADES_URL.replace(/&/g, '\\u0026'));
    expect(script).toContain('jwxt_grades_raw');
    expect(script).not.toMatch(/cxSave|method:\s*['"](?:PUT|DELETE|PATCH)/i);

    applyJwxtGradesSnapshot(
      [{ course: '国际金融法', grade: '91', credit: '3', gpa: '4.1', term: '2026-2027-1' }],
      '2026-12-29T08:00:00Z',
    );
    const summary = getGradesSummaryForPrompt(10);
    expect(summary).toContain('国际金融法');
    expect(summary).toContain('91');
    resetJwxtSnapshotsForTests();
  });
});
