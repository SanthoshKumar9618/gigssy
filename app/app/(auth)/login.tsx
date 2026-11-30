import React, { useState } from "react";
import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { apiFetch } from "../../src/api/client";
import { colors, radii, spacing } from "../../src/theme/tokens";

export default function LoginScreen() {
  const router = useRouter();
  const [phone, setPhone] = useState("+91");
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [status, setStatus] = useState("");

  async function requestOtp() {
    setStatus("Sending OTP...");
    try {
      await apiFetch("/v1/auth/otp/request", {
        method: "POST",
        body: JSON.stringify({ phone_e164: phone }),
      });
      setStep("otp");
      setStatus("OTP sent (valid 5 min).");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Failed to send OTP");
    }
  }

  async function verifyOtp() {
    try {
      await apiFetch("/v1/auth/otp/verify", {
        method: "POST",
        body: JSON.stringify({ phone_e164: phone, code: otp }),
      });
      router.replace("/(tabs)/feed");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Verification failed");
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Welcome to Gigssy</Text>
      <Text style={styles.subtitle}>
        One account for Find Work &amp; Need Help. Verify your mobile number with OTP.
      </Text>

      <TextInput
        style={styles.input}
        value={phone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
        placeholder="+919876543210"
      />

      {step === "otp" ? (
        <>
          <TextInput
            style={styles.input}
            value={otp}
            onChangeText={setOtp}
            keyboardType="number-pad"
            placeholder="6-digit OTP"
            maxLength={6}
          />
          <Pressable style={styles.btn} onPress={() => void verifyOtp()}>
            <Text style={styles.btnText}>Verify &amp; Continue</Text>
          </Pressable>
        </>
      ) : (
        <Pressable style={styles.btn} onPress={() => void requestOtp()}>
          <Text style={styles.btnText}>Send OTP</Text>
        </Pressable>
      )}

      {status ? <Text style={styles.status}>{status}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.lg, gap: spacing.md, backgroundColor: colors.paper },
  title: { fontSize: 24, fontWeight: "700", color: colors.ink },
  subtitle: { fontSize: 14, color: colors.inkMuted },
  input: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.sm,
    padding: spacing.md,
    fontSize: 16,
  },
  btn: {
    backgroundColor: colors.ink,
    padding: spacing.md,
    borderRadius: radii.sm,
    alignItems: "center",
  },
  btnText: { color: colors.paper, fontWeight: "700", fontSize: 15 },
  status: { fontSize: 13, color: colors.teal },
});
