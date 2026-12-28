import React from "react";
import { StyleSheet, View } from "react-native";
import { colors, spacing } from "../theme/tokens";
import { BottomBar, Button, Card, Screen, Text } from "../ui";
import { Check } from "../ui/icons";
import { PageNotice } from "./PageNotice";

interface Props {
  Icon: React.ComponentProps<typeof PageNotice>["Icon"];
  tone: "teal" | "amber";
  title: string;
  body: string;
  /** What it is used for and what not, one short line each. */
  points: string[];
  actionTitle: string;
  onAction: () => void;
  busy?: boolean;
  /** Left out where the page can't work without the permission. */
  laterTitle?: string;
  onLater?: () => void;
  /** The page has no header of its own above it. */
  topInset?: boolean;
}

/** Says why, before the phone's own permission question opens (step 6.1). */
export function PermissionIntro({
  Icon,
  tone,
  title,
  body,
  points,
  actionTitle,
  onAction,
  busy,
  laterTitle,
  onLater,
  topInset,
}: Props) {
  return (
    <View style={styles.page}>
      <Screen scroll edges={topInset ? ["top"] : []} style={styles.middle}>
        <PageNotice Icon={Icon} tone={tone} title={title} body={body} />
        <Card>
          {points.map((point) => (
            <View key={point} style={styles.point}>
              <View style={styles.tick}>
                <Check color={colors.tealInk} size={14} />
              </View>
              <Text variant="body" style={styles.flex}>
                {point}
              </Text>
            </View>
          ))}
        </Card>
      </Screen>
      <BottomBar>
        <Button title={actionTitle} variant="accent" block loading={busy} onPress={onAction} />
        {laterTitle && onLater ? <Button title={laterTitle} variant="ghost" block disabled={busy} onPress={onLater} /> : null}
      </BottomBar>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  middle: { flexGrow: 1, justifyContent: "center", gap: spacing.md },
  flex: { flex: 1 },
  point: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4, paddingVertical: spacing.xs },
  tick: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.tealSoft,
  },
});
