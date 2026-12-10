import '@/global.css';

import { Chivo_400Regular, Chivo_500Medium, Chivo_700Bold, Chivo_800ExtraBold } from '@expo-google-fonts/chivo';
import { ChivoMono_400Regular, ChivoMono_500Medium } from '@expo-google-fonts/chivo-mono';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { VersionGate } from '@/components/version-gate';
import { SignInSheet } from '@/components/sign-in-sheet';
import { Welcome } from '@/components/welcome';
import { Colors, Fonts } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useSettings } from '@/lib/settings';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const c = Colors[scheme];
  const showWelcome = !useSettings().welcomeSeen;
  const [loaded, error] = useFonts({
    Chivo_400Regular,
    Chivo_500Medium,
    Chivo_700Bold,
    Chivo_800ExtraBold,
    ChivoMono_400Regular,
    ChivoMono_500Medium,
  });

  useEffect(() => {
    if (loaded || error) SplashScreen.hideAsync();
  }, [loaded, error]);
  if (!loaded && !error) return null;

  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: { ...base.colors, background: c.bg, card: c.surface, text: c.ink, border: c.line, primary: c.accent },
  };

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider value={theme}>
          {/* While the welcome shows, screen readers skip the app behind it. */}
          <View style={{ flex: 1 }} aria-hidden={showWelcome} importantForAccessibility={showWelcome ? 'no-hide-descendants' : 'auto'}>
            <Stack
              screenOptions={{
                headerTitleStyle: { fontFamily: Fonts.bold },
                headerBackButtonDisplayMode: 'minimal',
                contentStyle: { backgroundColor: c.bg },
              }}>
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            </Stack>
          </View>
          {showWelcome && <Welcome />}
          {/* One sign-in sheet for the whole app (lib/sign-in.ts opens it). */}
          <SignInSheet />
          {/* Over everything, the welcome included, when this build is too old (T-0578). */}
          <VersionGate />
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
