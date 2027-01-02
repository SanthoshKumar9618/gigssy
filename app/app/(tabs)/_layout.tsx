import React from "react";
import { type Href, Redirect, Tabs, useRouter } from "expo-router";
import { useConversations, useMe, useMyApplications } from "../../src/api/queries";
import { unreadBadge } from "../../src/lib/chatOutbox";
import { waitingForMe } from "../../src/lib/myApplications";
import { useSession } from "../../src/auth/SessionContext";
import { Briefcase, CircleUser, ClipboardList, House, MapPin, MessageCircle, Plus } from "../../src/ui/icons";
import { useRoleMode } from "../../src/state/RoleContext";
import { colors } from "../../src/theme/tokens";
import { LoadingState } from "../../src/ui";
import { useT } from "../../src/i18n";
import { FloatingDock, type DockAction } from "../../src/components/FloatingDock";
import { RoundButton } from "../../src/components/RoundButton";
import { TabHeader } from "../../src/components/TabHeader";

export default function TabsLayout() {
  const { mode } = useRoleMode();
  const client = mode === "client";
  const { t } = useT();
  const router = useRouter();
  const { status } = useSession();
  const me = useMe();
  const apps = useMyApplications(!client);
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

  // The bar follows the side picked at the top of the two home tabs (redesign step 3, 22 Dec 2026).
  // Find work: Jobs, Applied, (Nearby), Chat, Profile. Need help: My gigs, (Post), Chat, Profile.
  // The design's Insights tab waits for a page to open.
  const middle = (onMap: boolean): DockAction => {
    if (client) {
      return {
        label: t("tabs.post"),
        accessibilityLabel: t("posts.new"),
        icon: <Plus color={colors.onPrimary} size={26} />,
        onPress: () => router.push("/jobs/new"),
      };
    }
    return {
      label: t("tabs.nearby"),
      accessibilityLabel: t("home.nearbyMap"),
      icon: <MapPin color={colors.onPrimary} size={26} />,
      selected: onMap,
      onPress: () => router.navigate({ pathname: "/(tabs)/feed", params: { view: "map" } }),
    };
  };

  return (
    <Tabs
      // Floating white bar (Visual system v3): see src/components/FloatingDock.tsx.
      tabBar={(props) => {
        const open = props.state.routes[props.state.index];
        const onMap = open.name === "feed" && (open.params as { view?: string } | undefined)?.view === "map";
        return <FloatingDock {...props} action={middle(onMap)} />;
      }}
      // Back on Applied, Chat and Profile is handled by TabHeader; on the two home tabs it leaves the app.
      backBehavior="none"
      screenOptions={{
        header: ({ options, route, navigation }) => (
          <TabHeader
            title={options.title ?? route.name}
            onHome={() => navigation.navigate(client ? "post" : "feed")}
            right={options.headerRight?.({ canGoBack: false })}
          />
        ),
        sceneStyle: { backgroundColor: colors.paper },
      }}
    >
      <Tabs.Screen
        name="feed"
        options={{
          headerShown: false, // the screen draws its own header (logo, alerts, distance)
          href: client ? null : undefined,
          tabBarLabel: t("tabs.jobs"),
          tabBarIcon: ({ color, size }) => <Briefcase color={color} size={size} />,
        }}
        // Jobs is the list, Nearby is the map: pressing Jobs always brings the list back. The usual
        // tab switch would reuse the address from before the press, so this replaces it.
        listeners={({ navigation }) => ({
          tabPress: (e) => {
            e.preventDefault();
            navigation.navigate("feed", { view: undefined });
          },
        })}
      />
      <Tabs.Screen
        name="applications"
        options={{
          href: client ? null : undefined,
          title: t("tabs.applications"),
          tabBarLabel: t("tabs.applied"),
          tabBarIcon: ({ color, size }) => <ClipboardList color={color} size={size} />,
          tabBarBadge: waitingForMe(apps.data),
          headerRight: () => <RoundButton kind="calendar" onPress={() => router.push("/calendar" as Href)} />,
        }}
      />
      <Tabs.Screen
        name="post"
        options={{
          headerShown: false,
          href: client ? undefined : null,
          tabBarLabel: t("tabs.myGigs"),
          tabBarIcon: ({ color, size }) => <House color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="chat"
        options={{
          title: t("hdr.chats"),
          tabBarLabel: t("tabs.chat"),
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
