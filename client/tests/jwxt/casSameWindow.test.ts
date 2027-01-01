import { describe, expect, it } from 'vitest';
import {
  CAS_LOGIN_URL,
  buildLoggedInDomProbeScript,
  buildSameWindowNavScript,
  isLoginOrAuthUrl,
  upgradeSwuplHttpsUrl,
} from '../../src/jwxt/webLoginScripts';

describe('教务统一身份认证同窗跳转与真登录校验（v2.0.0 / AC-32）', () => {
  it('CAS_LOGIN_URL 指向西政教务真实 SSO 入口 https://njwxt.swupl.edu.cn/sso/zllogin', () => {
    expect(CAS_LOGIN_URL).toBe('https://njwxt.swupl.edu.cn/sso/zllogin');
  });

  it('upgradeSwuplHttpsUrl 仅把校内 http:// 链接升级为 https://', () => {
    expect(upgradeSwuplHttpsUrl('http://njwxt.swupl.edu.cn/sso/zllogin')).toBe(
      'https://njwxt.swupl.edu.cn/sso/zllogin',
    );
    expect(upgradeSwuplHttpsUrl('http://dc.swupl.edu.cn/cas/login')).toBe(
      'https://dc.swupl.edu.cn/cas/login',
    );
    expect(upgradeSwuplHttpsUrl('https://njwxt.swupl.edu.cn/sso/zllogin')).toBe(
      'https://njwxt.swupl.edu.cn/sso/zllogin',
    );
    expect(upgradeSwuplHttpsUrl('http://example.com/a')).toBe('http://example.com/a');
  });

  it('isLoginOrAuthUrl 准确识别教务登录页与统一认证页面', () => {
    expect(isLoginOrAuthUrl('https://njwxt.swupl.edu.cn/jwglxt/xtgl/login_slogin.html')).toBe(true);
    expect(isLoginOrAuthUrl('https://njwxt.swupl.edu.cn/sso/zllogin')).toBe(true);
    expect(isLoginOrAuthUrl('https://dc.swupl.edu.cn/cas/login?service=x')).toBe(true);
    expect(isLoginOrAuthUrl('https://njwxt.swupl.edu.cn/jwglxt/xtgl/index_initMenu.html')).toBe(false);
  });

  it('buildSameWindowNavScript 重写 window.open、剥离 target=_blank 并把校内 http 升级为 https', () => {
    const script = buildSameWindowNavScript();
    expect(script).toContain('window.open = function');
    expect(script).toContain("removeAttribute('target')");
    expect(script).toContain('upgradeSwupl');

    let navigated = '';
    const fakeWindow = {
      location: {
        get href() {
          return navigated;
        },
        set href(v: string) {
          navigated = v;
        },
      },
      open: (() => null) as (url?: string) => unknown,
      __campusSameWindowInstalled: false,
    };
    const fakeDocument = {
      addEventListener: () => {},
    };
    const runner = new Function('window', 'document', 'URL', script);
    runner(fakeWindow, fakeDocument, URL);

    fakeWindow.open('http://njwxt.swupl.edu.cn/sso/zllogin');
    expect(navigated).toBe('https://njwxt.swupl.edu.cn/sso/zllogin');
  });

  it('buildLoggedInDomProbeScript 在存在密码框或登录 URL 时判定 isLoggedIn=false', () => {
    const script = buildLoggedInDomProbeScript('https://njwxt.swupl.edu.cn/jwglxt/xtgl/index_initMenu.html');
    const messages: string[] = [];
    const makeEnv = (href: string, hasPw: boolean) => ({
      window: {
        location: { href },
        getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
        ReactNativeWebView: { postMessage: (s: string) => messages.push(s) },
      },
      document: {
        querySelectorAll: (sel: string) =>
          sel === 'input[type="password"]' && hasPw
            ? [{ getBoundingClientRect: () => ({ width: 100, height: 30 }) }]
            : [],
        querySelector: () => null,
      },
    });

    const envFalse = makeEnv('https://njwxt.swupl.edu.cn/jwglxt/xtgl/login_slogin.html', true);
    new Function('window', 'document', script)(envFalse.window, envFalse.document);
    expect(JSON.parse(messages[0])).toMatchObject({ type: 'jwxt_session_verified', isLoggedIn: false });

    const envTrue = makeEnv('https://njwxt.swupl.edu.cn/jwglxt/xtgl/index_initMenu.html', false);
    new Function('window', 'document', script)(envTrue.window, envTrue.document);
    expect(JSON.parse(messages[1])).toMatchObject({ type: 'jwxt_session_verified', isLoggedIn: true });
  });
});
