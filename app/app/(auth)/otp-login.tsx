import React, { useEffect, useState } from "react";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { friendlyMessage, isApiError } from "../../src/api/client";
import { useCodeChannel } from "../../src/api/queries";
import { useSession } from "../../src/auth/SessionContext";
import { CODE_LENGTH, CodeBoxes, countdown, RESEND_AFTER_S } from "../../src/components/CodeBoxes";
import { toEmail } from "../../src/lib/identifier";
import { toIndianE164 } from "../../src/lib/phone";
import { colors, radii, shadows, spacing } from "../../src/theme/tokens";
import { Button, Screen, Text, TextField } from "../../src/ui";
import { Mail, MessageCircle } from "../../src/ui/icons";
import { useT } from "../../src/i18n";

/**
 * Sign in with a 6-digit code: works with or without a password. U4: the sign-in screen
 * sends the code and opens this at the code step (`phone` + `last4`, or `email` + `sentTo`
 * while codes go by email); opened directly it asks for the number or email first.
 */
export default function OtpLoginScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    phone?: string;
    last4?: string;
    email?: string;
    sentTo?: string;
  }>();
  const { t } = useT();
  const { status, requestOtp, verifyOtp, requestEmailCode, verifyEmailCode } = useSession();
  const channel = useCodeChannel();
  const byEmail = params.email ? true : params.phone ? false : channel === "email";
  const fromSignIn = !!(params.phone || params.email);
  const [phone, setPhone] = useState(params.phone ?? "");
  const [email, setEmail] = useState(params.email ?? "");
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState<"phone" | "otp">(fromSignIn ? "otp" : "phone");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState((byEmail ? params.sentTo : params.last4) ?? "");
  const [wait, setWait] = useState(fromSignIn ? RESEND_AFTER_S : 0);

  useEffect(() => {
    if (step !== "otp" || wait <= 0) return;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [step, wait]);

  const e164 = toIndianE164(phone);
  const cleanEmail = toEmail(email);
  if (status === "signedIn") return <Redirect href="/(tabs)/feed" />;

  async function sendOtp() {
    if (byEmail ? !cleanEmail : !e164) {
      setError(t(byEmail ? "auth.emailBad" : "auth.phoneError"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (byEmail && cleanEmail) setSentTo((await requestEmailCode(cleanEmail)).email_masked);
      else if (e164) setSentTo((await requestOtp(e164)).phone_last4);
      setOtp("");
      setStep("otp");
      setWait(RESEND_AFTER_S);
    } catch (err) {
      setError(isApiError(err, "VALIDATION_ERROR") ? t("auth.phoneInvalid") : friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirmOtp(code = otp) {
    if (code.length !== CODE_LENGTH) return;
    if (byEmail ? !cleanEmail : !e164) return;
    setBusy(true);
    setError(null);
    try {
      if (byEmail && cleanEmail) await verifyEmailCode(cleanEmail, code);
      else if (e164) await verifyOtp(e164, code);
      router.replace("/(tabs)/feed");
    } catch (err) {
      setError(friendlyMessage(err));
      setOtp("");
    } finally {
      setBusy(false);
    }
  }

  function changeNumber() {
    if (fromSignIn) {
      router.back();
      return;
    }
    setStep("phone");
    setOtp("");
    setError(null);
  }

  if (step === "phone") {
    return (
      <Screen scroll>
        <Text variant="title">{t("auth.otpTitle")}</Text>
        <Text variant="body" color="inkMuted">
          {t(byEmail ? "auth.otpIntroEmail" : "auth.otpIntro")}
        </Text>
        {byEmail ? (
          <TextField
            label={t("auth.email")}
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            placeholder="you@example.com"
            editable={!busy}
            error={error}
            onSubmitEditing={() => void sendOtp()}
          />
        ) : (
          <TextField
            label={t("auth.mobile")}
            prefix="+91"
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
        )}
        <Button title={t("auth.sendOtp")} variant="accent" block loading={busy} onPress={() => void sendOtp()} />
      </Screen>
    );
  }

  return (
    <View style={styles.fill}>
      <Screen scroll edges={[]}>
        <Text variant="title">{t("auth.codeTitle")}</Text>
        <Text variant="body" color="inkMuted">
          {byEmail ? t("auth.sentToEmail", { email: sentTo }) : t("auth.sentTo", { last4: sentTo })}
        </Text>
        <CodeBoxes
          value={otp}
          onChange={(c) => {
            setOtp(c);
            setError(null);
          }}
          onComplete={(c) => void confirmOtp(c)}
          label={t("auth.codePlaceholder")}
          error={!!error}
          editable={!busy}
        />
        {error ? (
          <Text variant="caption" color="coralInk" role="alert">
            {error}
          </Text>
        ) : (
          <View style={styles.hint}>
            {byEmail ? (
              <Mail color={colors.tealInk} size={16} />
            ) : (
              <MessageCircle color={colors.tealInk} size={16} />
            )}
            <Text variant="caption" color="inkMuted" style={styles.flex}>
              {t(byEmail ? "auth.emailFill" : "auth.smsFill")}
            </Text>
          </View>
        )}
        <Button
          title={wait > 0 ? t("auth.resendIn", { time: countdown(wait) }) : t("auth.resend")}
          variant="secondary"
          block
          disabled={wait > 0 || busy}
          onPress={() => void sendOtp()}
        />
        <Button
          title={t(byEmail ? "auth.changeEmail" : "auth.changeNumber")}
          variant="ghost"
          block
          disabled={busy}
          onPress={changeNumber}
        />
      </Screen>
      <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, spacing.sm) + spacing.sm }]}>
        <Button
          title={t("auth.verify")}
          variant="accent"
          block
          loading={busy}
          disabled={otp.length !== CODE_LENGTH}
          onPress={() => void confirmOtp()}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  hint: { flexDirection: "row", alignItems: "center", gap: spacing.xs + 2 },
  bar: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm + 2,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.card,
    borderTopRightRadius: radii.card,
    ...shadows.card,
  },
});
