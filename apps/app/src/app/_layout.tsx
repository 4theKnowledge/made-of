import '@/global.css';

import { Chivo_400Regular, Chivo_500Medium, Chivo_700Bold, Chivo_800ExtraBold } from '@expo-google-fonts/chivo';
import { ChivoMono_400Regular, ChivoMono_500Medium } from '@expo-google-fonts/chivo-mono';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { VersionGate } from '@/components/version-gate';
import { SignInSheet } from '@/components/sign-in-sheet';
import { SiteBanner } from '@/components/site-banner';
import { UpdateBanner } from '@/components/update-banner';
import { ToastHost } from '@/components/toast';
import { Welcome } from '@/components/welcome';
import { Colors, Fonts } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { prefetchHome } from '@/lib/home-prefetch';
import { useSettings } from '@/lib/settings';

SplashScreen.preventAutoHideAsync();

// Play's data starts loading behind the splash (T-0673). The splash waits for
// it, but never longer than SPLASH_WAIT_MS, so a slow or missing connection
// opens the app as before and Play fills in when the answer lands.
const SPLASH_WAIT_MS = 1500;
let homeSettled = false;
const homeWait = Promise.race([prefetchHome(), new Promise<void>((r) => setTimeout(r, SPLASH_WAIT_MS))]).then(() => {
  homeSettled = true;
});

/**
 * Last resort for a screen that throws while rendering: a calm message and
 * Try again, instead of the release build aborting the whole app (T-0595:
 * TestFlight build 2 died on the Leaderboard screen reading a sign-in page
 * as data).
 */
export function ErrorBoundary({ error, retry }: { error: Error; retry: () => Promise<void> }) {
  const c = Colors[useColorScheme() === 'dark' ? 'dark' : 'light'];
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 32, backgroundColor: c.bg }}>
      <Text style={{ fontFamily: Fonts.bold, fontSize: 18, color: c.ink, textAlign: 'center' }}>Something went wrong</Text>
      <Text style={{ fontFamily: Fonts.body, fontSize: 14, lineHeight: 20, color: c.muted, textAlign: 'center' }}>
        {`This screen hit a problem. Try again, and if it keeps happening, let us know.\n\n${error.message}`.slice(0, 400)}
      </Text>
      <Pressable
        onPress={() => void retry()}
        accessibilityRole="button"
        style={({ pressed }) => ({ paddingHorizontal: 18, height: 40, justifyContent: 'center', borderRadius: 6, borderWidth: 1.5, borderColor: c.ink, opacity: pressed ? 0.6 : 1 })}>
        <Text style={{ fontFamily: Fonts.bold, fontSize: 14, color: c.ink }}>Try again</Text>
      </Pressable>
    </View>
  );
}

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

  const [homeReady, setHomeReady] = useState(homeSettled);
  useEffect(() => {
    if (homeReady) return;
    let live = true;
    void homeWait.then(() => live && setHomeReady(true));
    return () => {
      live = false;
    };
  }, [homeReady]);
  useEffect(() => {
    if ((loaded || error) && homeReady) SplashScreen.hideAsync();
  }, [loaded, error, homeReady]);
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
            {/* The site banner, pinned at the top of the app under the status
                bar (C71); nothing when there's no banner. */}
            <SiteBanner />
            {/* "Update ready · Restart" once an EAS Update has downloaded (T-0837). */}
            <UpdateBanner />
            {/* A provider of its own, so the screens' safe area starts under
                the banner (it measures its own place on screen). */}
            <SafeAreaProvider style={{ flex: 1 }}>
              <Stack
                screenOptions={{
                  headerTitleStyle: { fontFamily: Fonts.bold },
                  headerBackButtonDisplayMode: 'minimal',
                  contentStyle: { backgroundColor: c.bg },
                }}>
                <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              </Stack>
              {/* One alert toast host for the app (C70, lib/toast.ts). */}
              <ToastHost />
            </SafeAreaProvider>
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
