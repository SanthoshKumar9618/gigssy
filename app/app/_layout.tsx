import React, { useEffect } from "react";
// Import each weight by its own path: the package root would bundle every weight and
// italic of the family (several MB) when the app uses five files.
import { IBMPlexMono_500Medium } from "@expo-google-fonts/ibm-plex-mono/500Medium";
import { Inter_400Regular } from "@expo-google-fonts/inter/400Regular";
import { Inter_600SemiBold } from "@expo-google-fonts/inter/600SemiBold";
import { Inter_700Bold } from "@expo-google-fonts/inter/700Bold";
import { SpaceGrotesk_700Bold } from "@expo-google-fonts/space-grotesk/700Bold";
import { QueryClientProvider } from "@tanstack/react-query";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { connectOnline } from "../src/api/online";
import { connectAppFocus, makeQueryClient } from "../src/api/queryClient";
import { SessionProvider } from "../src/auth/SessionContext";
import { ChatSocketProvider } from "../src/realtime/ChatSocketProvider";
import { RoleProvider } from "../src/state/RoleContext";
import { colors, fonts } from "../src/theme/tokens";

// Keep the splash up until the brand fonts are ready, so text never flashes in the
// system font and then jumps.
void SplashScreen.preventAutoHideAsync();

const queryClient = makeQueryClient();

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    SpaceGrotesk_700Bold,
    Inter_400Regular,
    Inter_600SemiBold,
    Inter_700Bold,
    IBMPlexMono_500Medium,
  });
  // A font that fails to load is not fatal: the app falls back to the system font.
  const ready = fontsLoaded || fontError != null;

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  useEffect(connectAppFocus, []);
  useEffect(() => connectOnline(queryClient), []);

  if (!ready) return null;

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
        <ChatSocketProvider>
        <RoleProvider>
          <StatusBar style="dark" />
          <Stack
            screenOptions={{
              headerStyle: { backgroundColor: colors.paper },
              headerTintColor: colors.ink,
              headerTitleStyle: { fontFamily: fonts.sansSemi },
              headerShadowVisible: false,
              contentStyle: { backgroundColor: colors.paper },
            }}
          >
            <Stack.Screen name="index" options={{ headerShown: false }} />
            <Stack.Screen name="(auth)/login" options={{ headerShown: false }} />
            <Stack.Screen name="(auth)/otp-login" options={{ title: "Sign in with a code" }} />
            <Stack.Screen name="(auth)/signup" options={{ title: "Create account" }} />
            <Stack.Screen name="(auth)/forgot-password" options={{ title: "Forgot password" }} />
            <Stack.Screen name="(auth)/kyc" options={{ title: "KYC Verification" }} />
            <Stack.Screen name="onboarding" options={{ headerShown: false, gestureEnabled: false }} />
            <Stack.Screen name="edit-profile" options={{ title: "Edit profile" }} />
            <Stack.Screen name="notification-settings" options={{ title: "Notification settings" }} />
            <Stack.Screen name="pano/[jobId]" options={{ title: "360° entrance" }} />
            <Stack.Screen name="rate/[jobId]" options={{ title: "Rate your gig" }} />
            <Stack.Screen name="report/[userId]" options={{ title: "Report or block" }} />
            <Stack.Screen name="blocked" options={{ title: "Blocked people" }} />
            <Stack.Screen name="police-check" options={{ title: "Police verification" }} />
            <Stack.Screen name="privacy" options={{ title: "Privacy & your data" }} />
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="jobs/new" options={{ title: "Post a gig" }} />
            <Stack.Screen name="jobs/posted" options={{ title: "Gig posted", headerBackVisible: false, gestureEnabled: false }} />
            <Stack.Screen name="jobs/[id]" options={{ title: "Gig details" }} />
            <Stack.Screen name="unlock/[applicationId]" options={{ title: "Unlock Contact" }} />
            <Stack.Screen name="chat/[conversationId]" options={{ title: "Chat" }} />
            <Stack.Screen name="inbox" options={{ title: "Alerts" }} />
          </Stack>
        </RoleProvider>
        </ChatSocketProvider>
        </SessionProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
