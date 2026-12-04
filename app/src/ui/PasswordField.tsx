import React, { useState } from "react";
import { Pressable } from "react-native";
import { colors } from "../theme/tokens";
import { Eye, EyeOff } from "./icons";
import { TextField, type TextFieldProps } from "./TextField";

/** Password box with a show/hide eye. Hidden by default; the eye is a real, labelled button. */
export function PasswordField(props: Omit<TextFieldProps, "secureTextEntry" | "right">) {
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
          accessibilityLabel={visible ? "Hide password" : "Show password"}
          hitSlop={8}
          onPress={() => setVisible((v) => !v)}
        >
          <Icon size={22} color={colors.inkMuted} />
        </Pressable>
      }
    />
  );
}
