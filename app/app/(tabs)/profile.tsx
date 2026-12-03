import React from "react";
import { useRouter, type Href } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { useMe } from "../../src/api/queries";
import { useSession } from "../../src/auth/SessionContext";
import { useRoleMode } from "../../src/state/RoleContext";
import { colors, radii, spacing, touch } from "../../src/theme/tokens";
import { Badge, Button, Card, ErrorState, LoadingState, Screen, Text } from "../../src/ui";
import { ChevronRight } from "../../src/ui/icons";

const LINKS: { label: string; href: Href }[] = [
  { label: "KYC & police verification", href: "/(auth)/kyc" },
  { label: "Notifications inbox", href: "/inbox" },
];

function MeCard() {
  const me = useMe();
  if (me.isPending) return <LoadingState label="Loading your profile…" />;
  if (me.isError) {
    return (
      <ErrorState
        message={friendlyMessage(me.error)}
        onRetry={() => void me.refetch()}
        retrying={me.isFetching}
      />
    );
  }
  const u = me.data;
  return (
    <Card>
      <Text variant="title">{u.display_name}</Text>
      <Text variant="caption" color="inkMuted">
        Mobile ending {u.phone_last4}
        {u.home_city_code ? ` • ${u.home_city_code}` : ""}
      </Text>
      <View style={styles.badges}>
        <Badge
          label={u.kyc_status === "verified" ? "KYC verified" : `KYC ${u.kyc_status}`}
          tone={u.kyc_status === "verified" ? "teal" : "amber"}
        />
        {u.rating_avg != null ? (
          <Badge label={`★ ${u.rating_avg.toFixed(1)} (${u.rating_count})`} tone="neutral" />
        ) : null}
        <Badge label={`${u.jobs_done} gigs done`} tone="neutral" />
      </View>
    </Card>
  );
}

export default function ProfileScreen() {
  const router = useRouter();
  const { status, signOut } = useSession();
  const { mode, toggleMode } = useRoleMode();

  if (status !== "signedIn") {
    return (
      <Screen edges={[]}>
        <Card>
          <Text variant="heading">You're not signed in</Text>
          <Text variant="caption" color="inkMuted">
            Sign in with your mobile number to apply for gigs or post one.
          </Text>
          <Button title="Sign in" block onPress={() => router.push("/(auth)/login")} />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen scroll edges={[]}>
      <MeCard />

      <Card>
        <Text variant="label" color="inkMuted">
          Active mode
        </Text>
        <Text variant="title" color="tealInk">
          {mode === "freelancer" ? "Find Work" : "Need Help"}
        </Text>
        <Button
          title={`Switch to ${mode === "freelancer" ? "Need Help" : "Find Work"}`}
          variant="secondary"
          block
          onPress={toggleMode}
        />
      </Card>

      {LINKS.map((l) => (
        <Pressable
          key={l.label}
          accessibilityRole="link"
          onPress={() => router.push(l.href)}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <Text variant="bodyStrong">{l.label}</Text>
          <ChevronRight color={colors.inkMuted} size={20} />
        </Pressable>
      ))}

      <Button title="Sign out" variant="danger" block onPress={() => void signOut()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  badges: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  row: {
    minHeight: touch.minHeight + 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.md,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.sm,
  },
  pressed: { backgroundColor: colors.paper },
});
