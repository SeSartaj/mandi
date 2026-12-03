import { PortalHost } from "@rn-primitives/portal";
import { LocaleProvider, Redirect, Stack, usePathname } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import type { PropsWithChildren } from "react";
import { View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";

import {
  AppLanguageProvider,
  AppLoadingScreen,
  useAppLanguage,
} from "@/i18n";
import { AuthProvider, useAuth } from "@/features/auth/hooks/use-auth";
import { SplashProvider, useSplashAppReady } from "@/features/splash";
import { AppThemeProvider, useAppTheme } from "@/features/theme";
import { AppQueryProvider } from "@/providers/app-query-provider";
import "./global.css";

// Kept at module scope so the native splash is held before the first render.
// From here on it belongs to `SplashProvider`, which hides it once the animated
// splash has a frame on screen.
SplashScreen.preventAutoHideAsync().catch((error: unknown) => {
  console.warn("[splash] Unable to hold the native splash screen.", error);
});

function RootNavigator() {
  const { languageInfo } = useAppLanguage();
  const { colors, resolvedMode } = useAppTheme();
  const { session, isLoading } = useAuth();
  const pathname = usePathname();
  const needsLogin = !session && pathname !== "/login";
  const alreadyLoggedIn = Boolean(session) && pathname === "/login";

  useSplashAppReady(!isLoading && !needsLogin && !alreadyLoggedIn);

  if (isLoading) {
    return <AppLoadingScreen />;
  }

  return (
    <LocaleProvider direction={languageInfo.direction}>
      <View
        className="flex-1 bg-background text-foreground"
        style={{ direction: languageInfo.direction }}
      >
        <StatusBar style={resolvedMode === "dark" ? "light" : "dark"} />
        {needsLogin ? <Redirect href="/login" /> : null}
        {alreadyLoggedIn ? <Redirect href="/(tabs)/(home)" /> : null}
        <Stack
          screenOptions={{
            animation: languageInfo.isRTL ? "ios_from_left" : "ios_from_right",
            gestureDirection: "horizontal",
            headerBackButtonDisplayMode: "minimal",
            headerShadowVisible: false,
            headerStyle: { backgroundColor: colors.background },
            headerTitleStyle: { color: colors.foreground },
            contentStyle: { backgroundColor: colors.background },
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="login" options={{ headerShown: false }} />
        </Stack>
        <PortalHost />
      </View>
    </LocaleProvider>
  );
}

/**
 * The animated splash is light or dark with the app's theme, so it sits right
 * inside the theme provider: the restored theme is the one thing it waits for.
 * Language, saved appearance and the first route all load underneath it.
 */
function ThemedSplashProvider({ children }: PropsWithChildren) {
  const { resolvedMode } = useAppTheme();
  return <SplashProvider appearance={resolvedMode}>{children}</SplashProvider>;
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <AppQueryProvider>
        <AppThemeProvider>
          <ThemedSplashProvider>
            <AppLanguageProvider>
              <AuthProvider>
                <RootNavigator />
              </AuthProvider>
            </AppLanguageProvider>
          </ThemedSplashProvider>
        </AppThemeProvider>
      </AppQueryProvider>
    </GestureHandlerRootView>
  );
}
