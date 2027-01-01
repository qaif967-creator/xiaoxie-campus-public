import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
}));

import {
  applyJwxtExamSnapshot,
  getExams,
  resetJwxtSnapshotsForTests,
} from '../src/data/campusData';
import {
  extractRoomFloor,
  formatShortRoomLabel,
  groupEmptyRoomsByFloor,
} from '../src/screens/emptyRoomsLayout';

const CLIENT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(CLIENT, rel), 'utf8');

afterEach(() => {
  resetJwxtSnapshotsForTests();
});

describe('v2.6.0 体验升级与长期规则单元测试', () => {
  it('getExams 过滤已结束考试、保留起止时间并按开考时间升序', () => {
    applyJwxtExamSnapshot(
      [
        {
          courseName: '早已考完的课',
          timeText: '2026-12-10(09:00-11:00)',
          room: '博学楼101',
        },
        {
          courseName: '民法总论',
          timeText: '2027-01-08(14:00-16:00)',
          room: '博学楼305',
          campus: '两江校区',
        },
        {
          courseName: '宪法学',
          timeText: '2027-01-05(09:00-11:00)',
          room: '毓秀楼201',
        },
      ],
      '2027-01-01T00:00:00Z',
      '2027-01-01',
    );
    const exams = getExams('2027-01-01');
    expect(exams.map((e) => e.courseName)).toEqual(['宪法学', '民法总论']);
    expect(exams[0].timeText).toBe('01月05日 09:00-11:00');
    expect(exams[0].daysLeft).toBe(4);
    expect(exams[1].timeText).toBe('01月08日 14:00-16:00');
    expect(exams[1].daysLeft).toBe(7);
  });

  it('emptyRoomsLayout 正确提取楼层、精简重复前缀并按楼层有序分组', () => {
    expect(extractRoomFloor('博学楼301', '3')).toBe('3楼');
    expect(extractRoomFloor('3205')).toBe('2楼');
    expect(extractRoomFloor('博学楼405')).toBe('4楼');
    expect(extractRoomFloor('体育场')).toBe('其他');

    expect(formatShortRoomLabel('博学楼301', '博学楼')).toBe('301');
    expect(formatShortRoomLabel('博学楼', '博学楼')).toBe('博学楼');

    const groups = groupEmptyRoomsByFloor(
      [
        { roomNo: '博学楼302', seats: 60, roomType: '智慧教室', floor: '3' },
        { roomNo: '博学楼105', seats: 120, roomType: '多媒体教室', floor: '1' },
        { roomNo: '博学楼301', seats: 60, roomType: '智慧教室', floor: '3' },
        { roomNo: '博学楼活动室' },
      ],
      '博学楼',
    );
    expect(groups.map((g) => g.floorKey)).toEqual(['1楼', '3楼', '其他']);
    expect(groups[1].rooms.map((r) => r.shortLabel)).toEqual(['301', '302']);
  });

  it('界面源码守卫：禁放开发者说明、资料库极简无搜索栏无重复数字、底栏真动画', () => {
    const library = read('src/screens/LibraryScreen.tsx');
    expect(library).not.toContain('library-search-input');
    expect(library).not.toContain('library-vector-meta');
    expect(library).not.toContain('已建离线向量索引');
    expect(library).not.toContain('个入口');

    const assistant = read('src/screens/AssistantScreen.tsx');
    expect(assistant).toContain('assistant-welcome');
    expect(assistant).toContain('assistant-quick-');
    expect(assistant).not.toContain('proactive-briefing-card');
    expect(assistant).not.toContain('已保存本机对话上下文');

    const nav = read('src/navigation/RootNavigator.tsx');
    expect(nav).toContain('TAB_SLIDE_DURATION_MS = 240');
    expect(nav).toContain('Easing.out(Easing.cubic)');
    expect(nav).toContain('sceneStyle');

    const settings = read('src/screens/SettingsScreen.tsx');
    expect(settings).toContain('syncScheduledNotifications');
    expect(settings).toContain('settings-byo-advanced-toggle');
    expect(settings).not.toContain('本机安全区');
  });
});
