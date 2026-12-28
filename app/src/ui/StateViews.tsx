import React from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { CircleAlert, Inbox } from "./icons";
import { colors, radii, spacing } from "../theme/tokens";
import { Button } from "./Button";
import { Text } from "./Text";
import { useT } from "../i18n";

/**
 * Every screen that loads data shows exactly one of: loading, empty, error, or the data.
 * Using the same three views everywhere keeps the app predictable.
 */

export function LoadingState({ label: given }: { label?: string }) {
  const { t } = useT(); // always called: hooks must run on every render
  const label = given ?? t("common.loading");
  return (
    <View style={styles.center} accessibilityRole="progressbar" accessibilityLabel={label}>
      <ActivityIndicator color={colors.teal} size="large" />
      <Text variant="caption" color="inkMuted">
        {label}
      </Text>
    </View>
  );
}

/** The big soft tile with one icon at the top of an empty or error page. Decorative. */
function IconTile({ tone, children }: { tone: "quiet" | "problem"; children: React.ReactNode }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.tile, { backgroundColor: tone === "problem" ? colors.coralSoft : colors.amberSoft }]}
    >
      {children}
    </View>
  );
}

export interface EmptyStateProps {
  title: string;
  /** What is missing, e.g. a chat bubble for "No chats yet". An inbox tray if left out. */
  Icon?: typeof Inbox;
  message?: string;
  actionTitle?: string;
  onAction?: () => void;
}

export function EmptyState({ title, message, Icon = Inbox, actionTitle, onAction }: EmptyStateProps) {
  return (
    <View style={styles.center}>
      <IconTile tone="quiet">
        <Icon color={colors.amberInk} size={40} strokeWidth={1.8} />
      </IconTile>
      <Text variant="title" style={styles.centerText}>
        {title}
      </Text>
      {message ? (
        <Text variant="body" color="inkMuted" style={styles.centerText}>
          {message}
        </Text>
      ) : null}
      {actionTitle && onAction ? (
        <Button title={actionTitle} variant="secondary" style={styles.action} onPress={onAction} />
      ) : null}
    </View>
  );
}

export interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  retrying?: boolean;
}

export function ErrorState({ title: given, message, onRetry, retrying = false }: ErrorStateProps) {
  const { t } = useT();
  const title = given ?? t("common.somethingWrong");
  return (
    <View style={styles.center} role="alert">
      <IconTile tone="problem">
        <CircleAlert color={colors.coralInk} size={40} strokeWidth={1.8} />
      </IconTile>
      <Text variant="title" style={styles.centerText}>
        {title}
      </Text>
      <Text variant="body" color="inkMuted" style={styles.centerText}>
        {message}
      </Text>
      {onRetry ? (
        <Button title={t("common.tryAgain")} variant="secondary" style={styles.action} onPress={onRetry} loading={retrying} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    padding: spacing.xl,
  },
  tile: {
    width: 84,
    height: 84,
    borderRadius: radii.xl,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: spacing.xs,
  },
  // Buttons sit on the left by default; here everything is centred.
  action: { alignSelf: "center", marginTop: spacing.sm, minWidth: 180 },
  centerText: { textAlign: "center" },
});
