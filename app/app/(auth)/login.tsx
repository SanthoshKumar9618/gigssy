import React, { useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { friendlyMessage, isApiError } from "../../src/api/client";
import { useSession } from "../../src/auth/SessionContext";
import { toIndianE164 } from "../../src/lib/phone";
import { spacing } from "../../src/theme/tokens";
import { Button, Logo, Screen, Text, TextField } from "../../src/ui";

export default function LoginScreen() {
  const router = useRouter();
  const { status, requestOtp, verifyOtp } = useSession();
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState("");

  const e164 = toIndianE164(phone);
  if (status === "signedIn") return <Redirect href="/(tabs)/feed" />;

  async function sendOtp() {
    if (!e164) {
      setError("Enter a 10-digit Indian mobile number.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await requestOtp(e164);
      setSentTo(res.phone_last4);
      setStep("otp");
    } catch (err) {
      setError(isApiError(err, "VALIDATION_ERROR") ? "Enter a valid mobile number." : friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirmOtp() {
    if (!e164) return;
    setBusy(true);
    setError(null);
    try {
      await verifyOtp(e164, otp);
      router.replace("/(tabs)/feed");
    } catch (err) {
      setError(friendlyMessage(err));
      setOtp("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen scroll>
      <View style={styles.brand}>
        <Logo size={64} />
      </View>
      <Text variant="title">Sign in</Text>
      <Text variant="body" color="inkMuted">
        One account to find work and to hire help. We'll text you a 6-digit code.
      </Text>

      {step === "phone" ? (
        <>
          <TextField
            label="Mobile number"
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            autoComplete="tel"
            textContentType="telephoneNumber"
            placeholder="98765 43210"
            editable={!busy}
            error={error}
            onSubmitEditing={() => void sendOtp()}
          />
          <Button title="Send OTP" block loading={busy} onPress={() => void sendOtp()} />
        </>
      ) : (
        <>
          <TextField
            label="OTP"
            value={otp}
            onChangeText={(v) => setOtp(v.replace(/\D/g, ""))}
            keyboardType="number-pad"
            autoComplete="sms-otp"
            textContentType="oneTimeCode"
            placeholder="6-digit code"
            maxLength={6}
            autoFocus
            hint={`Sent to the number ending ${sentTo}. Valid for 5 minutes.`}
            error={error}
          />
          <Button
            title="Verify & continue"
            block
            loading={busy}
            disabled={otp.length !== 6}
            onPress={() => void confirmOtp()}
          />
          <Button
            title="Change number"
            variant="ghost"
            block
            disabled={busy}
            onPress={() => {
              setStep("phone");
              setOtp("");
              setError(null);
            }}
          />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  brand: { paddingVertical: spacing.xl },
});
