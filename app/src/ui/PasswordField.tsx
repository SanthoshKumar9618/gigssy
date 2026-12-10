import React, { useState } from "react";
import { Pressable, StyleSheet } from "react-native";
import { colors, touch } from "../theme/tokens";
import { Eye, EyeOff } from "./icons";
import { TextField, type TextFieldProps } from "./TextField";
import { useT } from "../i18n";

/** Password box with a show/hide eye. Hidden by default; the eye is a real, labelled button. */
export function PasswordField(props: Omit<TextFieldProps, "secureTextEntry" | "right">) {
  const { t } = useT();
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <TextField
      autoCapitalize="none"
      autoCorrect={false}
      {...props}
      secureTextEntry={!visible}
      right={
        <Pressable
          role="button"
          accessibilityLabel={visible ? t("pw.hide") : t("pw.show")}
          style={styles.eye}
          onPress={() => setVisible((v) => !v)}
        >
          <Icon size={22} color={colors.inkMuted} />
        </Pressable>
      }
    />
  );
}

const styles = StyleSheet.create({
  eye: { width: touch.minHeight, height: touch.minHeight, alignItems: "center", justifyContent: "center" },
});
