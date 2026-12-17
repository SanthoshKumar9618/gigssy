import React from "react";
import { Redirect, Tabs } from "expo-router";
import { useConversations, useMe } from "../../src/api/queries";
import { unreadBadge } from "../../src/lib/chatOutbox";
import { useSession } from "../../src/auth/SessionContext";
import { Briefcase, CircleUser, MessageCircle, SquarePen } from "../../src/ui/icons";
import { useRoleMode } from "../../src/state/RoleContext";
import { colors } from "../../src/theme/tokens";
import { LoadingState } from "../../src/ui";
import { useT } from "../../src/i18n";
import { FloatingDock } from "../../src/components/FloatingDock";
import { TabHeader } from "../../src/components/TabHeader";

export default function TabsLayout() {
  const { mode, setMode } = useRoleMode();
  const client = mode === "client";
  const { t } = useT();
  const { status } = useSession();
  const me = useMe();
  const chats = useConversations(); // polled every 15 s; drives the Chat tab's unread badge

  // Auth gate: every tab needs a signed-in user. Signing out anywhere lands here.
  if (status === "loading") return <LoadingState label={t("common.starting")} />;
  if (status === "signedOut") return <Redirect href="/(auth)/login" />;
  // Onboarding gate (F1): no name or city yet -> that step first. If /v1/me fails (offline),
  // the tabs still open and each screen shows its own error instead of a dead end here.
  if (me.isPending) return <LoadingState label={t("common.starting")} />;
  // Terms gate (Google Play user-content rule): the current Terms + Privacy first. The server
  // refuses posting and applying without them too (TERMS_REQUIRED).
  if (me.data && me.data.terms_accepted === false) return <Redirect href="/terms" />;
  if (me.data && !me.data.profile_complete) return <Redirect href="/onboarding" />;

  // Four tabs, the same for everyone (17 Dec 2026). "Find work" and "Need help" are the two sides
  // of the app, so pressing one also picks the side; there is no second switch at the top.
  // Applications opens from Find work, and Post a gig from Need help.
  return (
    <Tabs
      // Floating white bar (Visual system v3): see src/components/FloatingDock.tsx.
      tabBar={(props) => <FloatingDock {...props} />}
      // Back on Chat and Profile is handled by TabHeader; on the two home tabs it leaves the app.
      backBehavior="none"
      screenOptions={{
        header: ({ options, route, navigation }) => (
          <TabHeader title={options.title ?? route.name} onHome={() => navigation.navigate(client ? "post" : "feed")} />
        ),
        sceneStyle: { backgroundColor: colors.paper },
      }}
    >
      <Tabs.Screen
        name="feed"
        options={{
          headerShown: false, // the screen draws its own header (logo, alerts, distance)
          tabBarLabel: t("onb.findWork"),
          tabBarIcon: ({ color, size }) => <Briefcase color={color} size={size} />,
        }}
        listeners={{ tabPress: () => setMode("freelancer") }}
      />
      <Tabs.Screen
        name="post"
        options={{
          headerShown: false,
          tabBarLabel: t("onb.needHelp"),
          tabBarIcon: ({ color, size }) => <SquarePen color={color} size={size} />,
        }}
        listeners={{ tabPress: () => setMode("client") }}
      />
      <Tabs.Screen
        name="chat"
        options={{
          title: t("tabs.chat"),
          tabBarIcon: ({ color, size }) => <MessageCircle color={color} size={size} />,
          tabBarBadge: unreadBadge(chats.data),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: t("tabs.profile"),
          tabBarIcon: ({ color, size }) => <CircleUser color={color} size={size} />,
        }}
      />
    </Tabs>
  );
}
