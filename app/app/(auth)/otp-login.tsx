import React, { useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { friendlyMessage, isApiError } from "../../src/api/client";
import { useSession } from "../../src/auth/SessionContext";
import { toIndianE164 } from "../../src/lib/phone";
import { Button, Screen, Text, TextField } from "../../src/ui";
import { useT } from "../../src/i18n";

/** Sign in with a 6-digit SMS code: works with or without a password. */
export default function OtpLoginScreen() {
  const router = useRouter();
  const { t } = useT();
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
      setError(t("auth.phoneError"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await requestOtp(e164);
      setSentTo(res.phone_last4);
      setStep("otp");
    } catch (err) {
      setError(isApiError(err, "VALIDATION_ERROR") ? t("auth.phoneInvalid") : friendlyMessage(err));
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
      <Text variant="title">{t("auth.otpTitle")}</Text>
      <Text variant="body" color="inkMuted">
        {t("auth.otpIntro")}
      </Text>

      {step === "phone" ? (
        <>
          <TextField
            label={t("auth.mobile")}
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
          <Button title={t("auth.sendOtp")} block loading={busy} onPress={() => void sendOtp()} />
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
            placeholder={t("auth.codePlaceholder")}
            maxLength={6}
            autoFocus
            hint={t("auth.sentTo", { last4: sentTo })}
            error={error}
          />
          <Button
            title={t("auth.verify")}
            block
            loading={busy}
            disabled={otp.length !== 6}
            onPress={() => void confirmOtp()}
          />
          <Button
            title={t("auth.changeNumber")}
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
