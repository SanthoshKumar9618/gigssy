import React, { useEffect } from "react";
// Import each weight by its own path: the package root would bundle every weight and
// italic of the family (several MB) when the app uses five files.
import { AnekLatin_600SemiBold } from "@expo-google-fonts/anek-latin/600SemiBold";
import { AnekLatin_700Bold } from "@expo-google-fonts/anek-latin/700Bold";
import { IBMPlexMono_500Medium } from "@expo-google-fonts/ibm-plex-mono/500Medium";
import { Inter_400Regular } from "@expo-google-fonts/inter/400Regular";
import { Inter_600SemiBold } from "@expo-google-fonts/inter/600SemiBold";
import { Inter_700Bold } from "@expo-google-fonts/inter/700Bold";
import { QueryClientProvider } from "@tanstack/react-query";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { connectOnline } from "../src/api/online";
import { connectAppFocus, makeQueryClient } from "../src/api/queryClient";
import { AppHeader } from "../src/components/AppHeader";
import { UpdateGate } from "../src/components/UpdateGate";
import { SessionProvider, useSession } from "../src/auth/SessionContext";
import { usePushRegistration } from "../src/lib/push";
import { useSessionGate } from "../src/lib/sessionGate";
import { ChatSocketProvider } from "../src/realtime/ChatSocketProvider";
import { RoleProvider } from "../src/state/RoleContext";
import { LanguageProvider, useT } from "../src/i18n";
import { colors } from "../src/theme/tokens";

// Keep the splash up until the brand fonts are ready, so text never flashes in the
// system font and then jumps.
void SplashScreen.preventAutoHideAsync();

const queryClient = makeQueryClient();

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    AnekLatin_600SemiBold,
    AnekLatin_700Bold,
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
      <LanguageProvider>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
        <ChatSocketProvider>
        <RoleProvider>
          <StatusBar style="dark" />
          <AppStack />
          <UpdateGate />
        </RoleProvider>
        </ChatSocketProvider>
        </SessionProvider>
      </QueryClientProvider>
      </LanguageProvider>
    </SafeAreaProvider>
  );
}

/** The screens. A child of LanguageProvider, so header titles follow the chosen language. */
function AppStack() {
  const { t } = useT();
  usePushRegistration(useSession().status === "signedIn");
  useSessionGate();
  return (
    <Stack
      screenOptions={{
        // Visual system v3: one header for every page (back, title, Gigssy icon).
        header: ({ back, navigation, options, route }) => (
          <AppHeader
            title={options.title ?? route.name}
            onBack={back && options.headerBackVisible !== false ? () => navigation.goBack() : undefined}
          />
        ),
        contentStyle: { backgroundColor: colors.paper },
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="language" options={{ headerShown: false }} />
      {/* These pages carry their own large title. */}
      <Stack.Screen name="(auth)/login" options={{ headerShown: false }} />
      <Stack.Screen name="(auth)/otp-login" options={{ headerShown: false }} />
      <Stack.Screen name="(auth)/signup" options={{ headerShown: false }} />
      <Stack.Screen name="(auth)/forgot-password" options={{ headerShown: false }} />
      <Stack.Screen name="(auth)/kyc" options={{ title: t("hdr.kyc") }} />
      <Stack.Screen name="why-id" options={{ title: t("hdr.kyc") }} />
      <Stack.Screen name="kyc/done" options={{ headerShown: false, animation: "none" }} />
      <Stack.Screen name="onboarding" options={{ headerShown: false, gestureEnabled: false }} />
      <Stack.Screen name="terms" options={{ headerShown: false, gestureEnabled: false }} />
      <Stack.Screen name="allow-notifications" options={{ headerShown: false, gestureEnabled: false }} />
      <Stack.Screen name="people/[userId]" options={{ title: t("hdr.person") }} />
      <Stack.Screen name="edit-profile" options={{ title: t("hdr.editProfile") }} />
      <Stack.Screen name="change-contact" options={{ title: "" }} />
      <Stack.Screen name="settings" options={{ title: t("hdr.settings") }} />
      <Stack.Screen name="notification-settings" options={{ title: t("hdr.notifications") }} />
      <Stack.Screen name="pano/[jobId]" options={{ title: t("hdr.pano") }} />
      <Stack.Screen name="rate/[jobId]" options={{ title: t("hdr.rate") }} />
      <Stack.Screen name="report/[userId]" options={{ title: t("hdr.report") }} />
      <Stack.Screen name="invite" options={{ title: t("hdr.invite") }} />
      <Stack.Screen name="plan" options={{ title: t("hdr.plan") }} />
      <Stack.Screen name="help/index" options={{ title: t("hdr.help") }} />
      <Stack.Screen name="help/new" options={{ title: t("hdr.newCase") }} />
      <Stack.Screen name="help/account" options={{ title: t("hdr.ask") }} />
      <Stack.Screen name="help/[caseId]" options={{ title: t("hdr.help") }} />
      <Stack.Screen name="money/index" options={{ title: t("money.title") }} />
      <Stack.Screen name="money/[paymentId]" options={{ title: t("money.payment") }} />
      <Stack.Screen name="performance" options={{ title: t("perf.title") }} />
      <Stack.Screen name="goals" options={{ title: t("goal.title") }} />
      <Stack.Screen name="availability" options={{ title: t("avail.title") }} />
      <Stack.Screen name="favourites" options={{ title: t("fav.title") }} />
      <Stack.Screen name="compare/[jobId]" options={{ title: t("cmp.title") }} />
      <Stack.Screen name="calendar" options={{ title: t("cal.title") }} />
      <Stack.Screen name="reminder" options={({ route }) => ({ title: t((route.params as { id?: string } | undefined)?.id ? "rem.edit" : "rem.add") })} />
      <Stack.Screen name="saved" options={{ title: t("saved.title") }} />
      <Stack.Screen name="blocked" options={{ title: t("hdr.blocked") }} />
      <Stack.Screen name="privacy" options={{ title: t("hdr.privacy") }} />
      <Stack.Screen name="delete-account" options={{ title: t("hdr.deleteAccount") }} />
      <Stack.Screen name="suspended" options={{ title: t("hdr.account") }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="jobs/new" options={{ title: t("hdr.newJob") }} />
      <Stack.Screen name="jobs/drafts" options={{ title: t("hdr.drafts") }} />
      <Stack.Screen name="jobs/edit/[id]" options={{ title: t("hdr.editGig") }} />
      <Stack.Screen name="jobs/posted" options={{ title: t("hdr.posted"), headerBackVisible: false, gestureEnabled: false }} />
      <Stack.Screen name="jobs/[id]" options={{ headerShown: false }} />
      <Stack.Screen name="applicants/[jobId]" options={{ headerShown: false }} />
      <Stack.Screen name="gig-day/[jobId]" options={{ headerShown: false }} />
      <Stack.Screen name="unlock/[applicationId]" options={{ headerShown: false }} />
      <Stack.Screen name="boost/[jobId]" options={{ title: t("boost.title") }} />
      <Stack.Screen name="chat/[conversationId]" options={{ headerShown: false }} />
      <Stack.Screen name="workers-map" options={{ title: t("hdr.workersMap") }} />
      <Stack.Screen name="map-check" options={{ title: "Map check" }} />
      <Stack.Screen name="inbox" options={{ title: t("hdr.inbox") }} />
    </Stack>
  );
}
