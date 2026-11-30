import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { RoleProvider } from "../src/state/RoleContext";
import { colors } from "../src/theme/tokens";

const queryClient = new QueryClient();

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <RoleProvider>
        <StatusBar style="dark" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: colors.paper },
            headerTintColor: colors.ink,
            contentStyle: { backgroundColor: colors.paper },
          }}
        >
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="(auth)/login" options={{ title: "Sign in" }} />
          <Stack.Screen name="(auth)/kyc" options={{ title: "KYC Verification" }} />
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="jobs/[id]" options={{ title: "Job Details" }} />
          <Stack.Screen name="unlock/[applicationId]" options={{ title: "Unlock Contact" }} />
          <Stack.Screen name="chat/[conversationId]" options={{ title: "Gig Chat" }} />
          <Stack.Screen name="inbox" options={{ title: "Notifications Inbox" }} />
        </Stack>
      </RoleProvider>
    </QueryClientProvider>
  );
}
