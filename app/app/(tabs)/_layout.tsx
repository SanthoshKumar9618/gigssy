import React from "react";
import { Redirect, Tabs } from "expo-router";
import { useConversations, useMe } from "../../src/api/queries";
import { unreadBadge } from "../../src/lib/chatOutbox";
import { useSession } from "../../src/auth/SessionContext";
import { Briefcase, CircleUser, ClipboardList, MessageCircle, SquarePen } from "../../src/ui/icons";
import { useRoleMode } from "../../src/state/RoleContext";
import { colors, fonts } from "../../src/theme/tokens";
import { LoadingState } from "../../src/ui";

export default function TabsLayout() {
  const { mode } = useRoleMode();
  const { status } = useSession();
  const me = useMe();
  const chats = useConversations(); // polled every 15 s; drives the Chat tab's unread badge

  // Auth gate: every tab needs a signed-in user. Signing out anywhere lands here.
  if (status === "loading") return <LoadingState label="Starting Gigssy…" />;
  if (status === "signedOut") return <Redirect href="/(auth)/login" />;
  // Onboarding gate (F1): no name or city yet -> that step first. If /v1/me fails (offline),
  // the tabs still open and each screen shows its own error instead of a dead end here.
  if (me.isPending) return <LoadingState label="Starting Gigssy…" />;
  if (me.data && !me.data.profile_complete) return <Redirect href="/onboarding" />;

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.tealInk,
        tabBarInactiveTintColor: colors.inkMuted,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        tabBarLabelStyle: { fontFamily: fonts.sansSemi, fontSize: 11 },
        headerStyle: { backgroundColor: colors.paper },
        headerTitleStyle: { fontFamily: fonts.display, fontSize: 20 },
        headerShadowVisible: false,
        headerTintColor: colors.ink,
      }}
    >
      <Tabs.Screen
        name="feed"
        options={{
          title: "Nearby Jobs",
          tabBarLabel: "Jobs",
          tabBarIcon: ({ color, size }) => <Briefcase color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="post"
        options={{
          title: mode === "client" ? "Post & Manage" : "My Posts",
          tabBarLabel: "Post",
          tabBarIcon: ({ color, size }) => <SquarePen color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="applications"
        options={{
          title: "Applications",
          tabBarIcon: ({ color, size }) => <ClipboardList color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="chat"
        options={{
          title: "Chat",
          tabBarIcon: ({ color, size }) => <MessageCircle color={color} size={size} />,
          tabBarBadge: unreadBadge(chats.data),
          tabBarBadgeStyle: { backgroundColor: colors.coralInk, color: colors.onDark },
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          tabBarIcon: ({ color, size }) => <CircleUser color={color} size={size} />,
        }}
      />
    </Tabs>
  );
}
