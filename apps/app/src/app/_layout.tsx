import '@/global.css';

import { Chivo_400Regular, Chivo_500Medium, Chivo_700Bold, Chivo_800ExtraBold } from '@expo-google-fonts/chivo';
import { ChivoMono_400Regular, ChivoMono_500Medium } from '@expo-google-fonts/chivo-mono';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';

import { Colors, Fonts } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const c = Colors[scheme];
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
    <ThemeProvider value={theme}>
      <Stack
        screenOptions={{
          headerTitleStyle: { fontFamily: Fonts.bold },
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: c.bg },
        }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="item/[code]" options={{ title: '' }} />
      </Stack>
    </ThemeProvider>
  );
}
