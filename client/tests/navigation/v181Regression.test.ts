import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const CLIENT = path.resolve(__dirname, '../..');
const read = (rel: string) => fs.readFileSync(path.join(CLIENT, rel), 'utf8');

describe('v1.8.1 三处真机修复契约', () => {
  it('教务自动脚本只在空表单探测后注入且提供清除本机账密', () => {
    const login = read('src/screens/JwxtLoginScreen.tsx');
    expect(login).toContain('jwxt_login_form_probe');
    expect(login).toContain('buildLoginFormProbeScript');
    expect(login).toContain('userHasValue === true || msg.pwHasValue === true');
    expect(login).toContain('jwxt-login-clear-creds');
    expect(login).toContain('injectedPagesRef');
  });

  it('分类展开去掉 LayoutAnimation 且首页推送卡共用单一键盘状态源', () => {
    const lib = read('src/screens/LibraryScreen.tsx');
    const toggleBody = lib.slice(lib.indexOf('const toggleCategory'), lib.indexOf('const handleOpenServiceUrl'));
    expect(toggleBody).not.toContain('configureSmoothLayout');
    expect(toggleBody).toContain('setExpandedCategories');

    const assistant = read('src/screens/AssistantScreen.tsx');
    expect(assistant).toContain('const keyboardVisible = state.keyboardVisible');
    expect(assistant).not.toContain('Keyboard.addListener');
    expect(assistant).toContain('assistant-welcome');
    expect(assistant).not.toContain('proactive-briefing-card');
  });
});
