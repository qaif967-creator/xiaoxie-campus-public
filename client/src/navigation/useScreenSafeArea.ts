import { Platform, StatusBar } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export function useScreenSafeArea(): { topPad: number; bottomPad: number } {
  const insets = useSafeAreaInsets();

  if (Platform.OS === 'web') {
    return { topPad: 0, bottomPad: 0 };
  }

  const topPad =
    Platform.OS === 'android'
      ? Math.max(insets.top, StatusBar.currentHeight ?? 0)
      : insets.top;

  return {
    topPad,
    bottomPad: insets.bottom,
  };
}

export function useHeaderTopPad(extra = 16): number {
  const { topPad } = useScreenSafeArea();
  return topPad + extra;
}
