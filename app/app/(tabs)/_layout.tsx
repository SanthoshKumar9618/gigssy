import React from "react";
import { StyleSheet, View } from "react-native";
import { Redirect, Tabs, useRouter } from "expo-router";
import { useConversations, useMe } from "../../src/api/queries";
import { unreadBadge } from "../../src/lib/chatOutbox";
import { useSession } from "../../src/auth/SessionContext";
import { Briefcase, CircleUser, ClipboardList, MessageCircle, Plus, SquarePen } from "../../src/ui/icons";
import { useRoleMode } from "../../src/state/RoleContext";
import { colors, fonts, radii } from "../../src/theme/tokens";
import { LoadingState } from "../../src/ui";
import { useT } from "../../src/i18n";
import { FloatingDock } from "../../src/components/FloatingDock";

export default function TabsLayout() {
  const { mode } = useRoleMode();
  const router = useRouter();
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

  // Four tabs that change with the side the user is on (UI redesign, Dec 2026):
  //   worker: Jobs, Applications, Chat, Profile
  //   client: My gigs, Post a gig, Chat, Profile
  // `href: null` hides a tab from the bar; its screen still opens from a link.
  return (
    <Tabs
      // Floating navy dock (Visual system v2, step V2): see src/components/FloatingDock.tsx.
      tabBar={(props) => <FloatingDock {...props} />}
      screenOptions={{
        headerStyle: { backgroundColor: colors.paper },
        headerTitleStyle: { fontFamily: fonts.display, fontSize: 20 },
        headerShadowVisible: false,
        headerTintColor: colors.ink,
      }}
    >
      <Tabs.Screen
        name="feed"
        options={{
          href: client ? null : undefined,
          headerShown: false, // the screen draws its own header (location, alerts, role switch)
          tabBarLabel: t("tabs.jobs"),
          tabBarIcon: ({ color, size }) => <Briefcase color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="post"
        options={{
          href: client ? undefined : null,
          headerShown: false,
          tabBarLabel: t("tabs.myGigs"),
          tabBarIcon: ({ color, size }) => <SquarePen color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="post-gig"
        options={{
          href: client ? undefined : null,
          tabBarLabel: t("tabs.postGig"),
          tabBarIcon: () => (
            <View style={styles.postIcon}>
              <Plus color={colors.ink} size={22} />
            </View>
          ),
        }}
        // The form is a full stack screen (with its own back button), not a tab.
        listeners={{
          tabPress: (e) => {
            e.preventDefault();
            router.push("/jobs/new");
          },
        }}
      />
      <Tabs.Screen
        name="applications"
        options={{
          href: client ? null : undefined,
          title: t("tabs.applications"),
          tabBarIcon: ({ color, size }) => <ClipboardList color={color} size={size} />,
        }}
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

const styles = StyleSheet.create({
  postIcon: {
    width: 48,
    height: 32,
    borderRadius: radii.md,
    backgroundColor: colors.amber,
    alignItems: "center",
    justifyContent: "center",
  },
});
