import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { hydrateJwxtSnapshotsFromStore } from './src/data/campusData';
import { secureStoreAdapter } from './src/net/secureStoreAdapter';
import { RootNavigator } from './src/navigation/RootNavigator';
import { AppSessionProvider } from './src/state/AppSessionContext';
import { colors } from './src/theme/tokens';

const campusNavigationTheme = {
  ...DefaultTheme,
  dark: false,
  colors: {
    ...DefaultTheme.colors,
    primary: colors.brandInk,
    background: colors.bgPage,
    card: colors.bgSurface,
    text: colors.textPrimary,
    border: colors.borderHairline,
    notification: colors.brandSeal,
  },
};

export default function App() {
  useEffect(() => {
    void hydrateJwxtSnapshotsFromStore(secureStoreAdapter);
  }, []);

  return (
    <View style={styles.root}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <AppSessionProvider>
          <StatusBar style="dark" />
          <NavigationContainer theme={campusNavigationTheme}>
            <RootNavigator />
          </NavigationContainer>
        </AppSessionProvider>
      </SafeAreaProvider>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPage,
  },
});
