import { describe, expect, it } from 'vitest';
import {
  BACK_BEHAVIOR,
  BOTTOM_TABS,
  CAPSULE_LABEL,
  FREEZE_ON_BLUR,
  INITIAL_ROUTE_NAME,
  SETTINGS_TITLE,
  STACK_ROUTES,
  UNMOUNT_ON_BLUR,
  shouldShowBottomTabBar,
} from '../src/navigation/navConfig';
import {
  appSessionReducer,
  getCurrentRouteForTabBar,
  initialAppSessionState,
  isBottomTabBarVisible,
} from '../src/state/appSessionReducer';

describe('navigation config & session reducer', () => {
  it('初始路由为 assistant 且底部 3 Tab 顺序固定', () => {
    expect(INITIAL_ROUTE_NAME).toBe('assistant');
    expect(BACK_BEHAVIOR).toBe('history');
    expect(UNMOUNT_ON_BLUR).toBe(false);
    expect(FREEZE_ON_BLUR.assistant).toBe(false);
    expect(FREEZE_ON_BLUR.schedule).toBe(true);
    expect(FREEZE_ON_BLUR.library).toBe(true);

    expect(BOTTOM_TABS.map((t) => t.name)).toEqual(['assistant', 'schedule', 'library']);
    expect(BOTTOM_TABS.map((t) => t.label)).toEqual(['小獬', '今日', '资料库']);
    expect(CAPSULE_LABEL).toBe('同步 / 设置');
    expect(SETTINGS_TITLE).toBe('同步与设置');

    expect(STACK_ROUTES).toContain('settings');
    expect(STACK_ROUTES).toContain('jwxt_login');
    expect(STACK_ROUTES).toContain('official_link');
    expect(STACK_ROUTES).toContain('library_doc');

    expect(shouldShowBottomTabBar('assistant', false)).toBe(true);
    expect(shouldShowBottomTabBar('settings', false)).toBe(false);
    expect(shouldShowBottomTabBar('assistant', true)).toBe(false);
  });

  it('切 settings 隐藏底栏且返回后草稿保留', () => {
    let state = initialAppSessionState;
    expect(state.activeTab).toBe('assistant');
    expect(state.draftByTab).toEqual({ assistant: '', schedule: '', library: '' });

    state = appSessionReducer(state, {
      type: 'SET_DRAFT',
      tab: 'assistant',
      text: '我这周的课',
    });
    state = appSessionReducer(state, {
      type: 'SET_DRAFT',
      tab: 'schedule',
      text: '日程草稿',
    });

    state = appSessionReducer(state, { type: 'NAVIGATE_STACK', route: 'settings' });
    expect(getCurrentRouteForTabBar(state)).toBe('settings');
    expect(isBottomTabBarVisible(state)).toBe(false);
    expect(state.draftByTab.assistant).toBe('我这周的课');
    expect(state.draftByTab.schedule).toBe('日程草稿');

    state = appSessionReducer(state, { type: 'POP_STACK' });
    expect(state.activeTab).toBe('assistant');
    expect(isBottomTabBarVisible(state)).toBe(true);
    expect(state.draftByTab.assistant).toBe('我这周的课');
    expect(state.draftByTab.schedule).toBe('日程草稿');

    state = appSessionReducer(state, { type: 'SET_KEYBOARD_VISIBLE', visible: true });
    expect(isBottomTabBarVisible(state)).toBe(false);

    state = appSessionReducer(state, { type: 'SET_KEYBOARD_VISIBLE', visible: false });
    expect(isBottomTabBarVisible(state)).toBe(true);

    state = appSessionReducer(state, { type: 'SET_ACTIVE_TAB', tab: 'schedule' });
    state = appSessionReducer(state, { type: 'SET_ACTIVE_TAB', tab: 'assistant' });
    expect(state.draftByTab.assistant).toBe('我这周的课');
    expect(state.draftByTab.schedule).toBe('日程草稿');

    state = appSessionReducer(state, { type: 'CLEAR_DRAFT', tab: 'assistant' });
    expect(state.draftByTab.assistant).toBe('');
    expect(state.draftByTab.schedule).toBe('日程草稿');
  });
});
