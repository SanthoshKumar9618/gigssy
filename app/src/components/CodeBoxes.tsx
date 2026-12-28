import React, { useRef, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { useT } from "../i18n";
import { colors, fonts, radii, spacing, touch } from "../theme/tokens";
import { Text } from "../ui";

export const CODE_LENGTH = 6;

/** Seconds before "Send a new code" is offered again. The server also caps codes per target. */
export const RESEND_AFTER_S = 30;

/** "0:07", for the resend countdown. */
export const countdown = (s: number) => `0:${String(s).padStart(2, "0")}`;

/** "Send a new code", or how long until it can be asked for. Its words stay readable while waiting. */
export function ResendLink({ wait, busy, onPress }: { wait: number; busy: boolean; onPress: () => void }) {
  const { t } = useT();
  const title = wait > 0 ? t("auth.resendIn", { time: countdown(wait) }) : t("auth.resend");
  const disabled = wait > 0 || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={styles.resend}
    >
      <Text variant={wait > 0 ? "body" : "bodyStrong"} color={disabled ? "inkMuted" : "tealInk"}>
        {title}
      </Text>
    </Pressable>
  );
}

/**
 * Six boxes for an SMS code (U4). One real TextInput sits on top, invisible, so paste, the
 * keyboard's SMS suggestion (Android `sms-otp`, iOS `oneTimeCode`) and screen readers all
 * work on a single field; the boxes only draw what it holds.
 */
export function CodeBoxes({
  value,
  onChange,
  label,
  error,
  editable = true,
  onComplete,
}: {
  value: string;
  onChange: (code: string) => void;
  label: string;
  error?: boolean;
  editable?: boolean;
  onComplete?: (code: string) => void;
}) {
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  return (
    <Pressable onPress={() => input.current?.focus()} accessible={false}>
      <View style={styles.row} importantForAccessibility="no-hide-descendants">
        {Array.from({ length: CODE_LENGTH }, (_, i) => {
          const active = focused && i === Math.min(value.length, CODE_LENGTH - 1);
          return (
            <View
              key={i}
              testID="code-box"
              style={[
                styles.box,
                value[i] ? styles.filled : null,
                active ? styles.active : null,
                error ? styles.error : null,
              ]}
            >
              <Text variant="title" style={styles.digit}>
                {value[i] ?? ""}
              </Text>
            </View>
          );
        })}
      </View>
      <TextInput
        ref={input}
        accessibilityLabel={label}
        value={value}
        onChangeText={(v) => {
          const code = v.replace(/\D/g, "").slice(0, CODE_LENGTH);
          onChange(code);
          if (code.length === CODE_LENGTH) onComplete?.(code);
        }}
        keyboardType="number-pad"
        autoComplete="sms-otp"
        textContentType="oneTimeCode"
        maxLength={CODE_LENGTH}
        autoFocus
        editable={editable}
        caretHidden
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={styles.hidden}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  resend: { minHeight: touch.minHeight, justifyContent: "center", flexShrink: 1 },
  row: { flexDirection: "row", gap: spacing.sm, justifyContent: "space-between" },
  box: {
    flex: 1,
    height: 58,
    maxWidth: 52,
    borderRadius: radii.md + 2,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  filled: { borderColor: colors.ink },
  active: { borderColor: colors.amber, borderWidth: 2 },
  error: { borderColor: colors.coralInk },
  digit: { fontFamily: fonts.mono },
  hidden: { ...StyleSheet.absoluteFill, opacity: 0, color: "transparent" },
});
