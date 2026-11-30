import React from "react";
import { Tabs } from "expo-router";
import { useRoleMode } from "../../src/state/RoleContext";
import { colors } from "../../src/theme/tokens";

export default function TabsLayout() {
  const { mode } = useRoleMode();

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.teal,
        tabBarInactiveTintColor: colors.inkMuted,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        headerStyle: { backgroundColor: colors.paper },
        headerTintColor: colors.ink,
      }}
    >
      <Tabs.Screen name="feed" options={{ title: "Nearby Jobs" }} />
      <Tabs.Screen
        name="post"
        options={{ title: mode === "client" ? "Post & Manage" : "My Posts" }}
      />
      <Tabs.Screen name="applications" options={{ title: "Applications" }} />
      <Tabs.Screen name="chat" options={{ title: "Chat" }} />
      <Tabs.Screen name="profile" options={{ title: "Profile" }} />
    </Tabs>
  );
}
