import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const CLIENT = path.resolve(__dirname, '../..');
const read = (rel: string) => fs.readFileSync(path.join(CLIENT, rel), 'utf8');

describe('安全区与切页动画（PRD 1.6.0 / T-033）', () => {
  it('栈页面动画启用且所有主页面顶栏使用安全区insets', () => {
    const nav = read('src/navigation/RootNavigator.tsx');
    expect(nav).toContain("animation: 'slide_from_right'");
    expect(nav).not.toMatch(/Stack\.Navigator[\s\S]*animation:\s*'none'/);
    expect(nav).toContain('useScreenSafeArea');
    expect(nav).toContain('bottomPad');

    const hook = read('src/navigation/useScreenSafeArea.ts');
    expect(hook).toContain('useSafeAreaInsets');
    expect(hook).toContain('StatusBar.currentHeight');
    expect(hook).toContain('useHeaderTopPad');

    const topBar = read('src/components/UnifiedTopBar.tsx');
    expect(topBar).toContain('useScreenSafeArea');

    for (const file of [
      'src/screens/AssistantScreen.tsx',
      'src/screens/ScheduleScreen.tsx',
      'src/screens/LibraryScreen.tsx',
    ]) {
      const src = read(file);
      expect(
        src.includes('UnifiedTopBar') || src.includes('useHeaderTopPad'),
        `${file} 应使用 UnifiedTopBar 或 useHeaderTopPad`,
      ).toBe(true);
    }

    for (const file of [
      'src/screens/SettingsScreen.tsx',
      'src/screens/JwxtLoginScreen.tsx',
      'src/screens/CreditDetailScreen.tsx',
      'src/screens/DocDetailScreen.tsx',
      'src/screens/PlaceholderScreens.tsx',
    ]) {
      expect(read(file), `${file} 应使用 useHeaderTopPad`).toContain('useHeaderTopPad');
    }
  });

  it('状态栏底色与公文纸一致且深色图标', () => {
    const styles = read('android/app/src/main/res/values/styles.xml');
    expect(styles).toContain('android:statusBarColor">#F3F4F1');
    expect(styles).toContain('android:windowLightStatusBar">true');
  });
});
