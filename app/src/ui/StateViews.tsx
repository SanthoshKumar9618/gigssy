import React from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { CircleAlert, Inbox } from "./icons";
import { colors, spacing } from "../theme/tokens";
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

export interface EmptyStateProps {
  title: string;
  message?: string;
  actionTitle?: string;
  onAction?: () => void;
}

export function EmptyState({ title, message, actionTitle, onAction }: EmptyStateProps) {
  return (
    <View style={styles.center}>
      <Inbox color={colors.inkFaint} size={40} />
      <Text variant="heading" style={styles.centerText}>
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
      <CircleAlert color={colors.coral} size={40} />
      <Text variant="heading" style={styles.centerText}>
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
  // Buttons sit on the left by default; here everything is centred.
  action: { alignSelf: "center", marginTop: spacing.sm, minWidth: 180 },
  centerText: { textAlign: "center" },
});
