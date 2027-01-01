import React, { useEffect, useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { BackHandler, StyleSheet, View } from "react-native";
import { friendlyMessage, isApiError } from "../../src/api/client";
import { useCodeChannel } from "../../src/api/queries";
import { useSession } from "../../src/auth/SessionContext";
import { toEmail, toLoginIdentifier } from "../../src/lib/identifier";
import { toIndianE164 } from "../../src/lib/phone";
import { colors, spacing } from "../../src/theme/tokens";
import { AuthPage } from "../../src/components/AuthPage";
import { Button, Logo, PasswordField, Text, TextField, TextLink } from "../../src/ui";
import { ArrowRight, CircleUser, Lock, Mail, Smartphone } from "../../src/ui/icons";
import { useT } from "../../src/i18n";

/**
 * Sign in. The first page asks for mobile-or-email + password, with "Forgot password?" under it
 * (owner's decision, 29 Dec 2026; before that the code form came first). Signing in with a code
 * is one tap away: by SMS, or by email while codes go by email (12 Dec 2026).
 */
export default function LoginScreen() {
  const router = useRouter();
  const { t } = useT();
  const { status, signInWithPassword, requestOtp, requestEmailCode } = useSession();
  const byEmail = useCodeChannel() === "email";
  const [email, setEmail] = useState("");
  const [mode, setMode] = useState<"otp" | "password">("password");
  const [phone, setPhone] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [idError, setIdError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The code form looks like a page of its own, so the phone's back button leaves it too.
  useEffect(() => {
    if (mode !== "otp") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setMode("password");
      return true;
    });
    return () => sub.remove();
  }, [mode]);

  if (status === "signedIn") return <Redirect href="/(tabs)/feed" />;

  async function signIn() {
    const id = toLoginIdentifier(identifier);
    setIdError(id ? null : t("auth.idError"));
    setError(null);
    if (!id || !password) {
      if (id) setError(t("auth.passwordMissing"));
      return;
    }
    setBusy(true);
    try {
      await signInWithPassword(id, password);
      router.replace("/(tabs)/feed");
    } catch (err) {
      setError(friendlyMessage(err));
      setPassword("");
    } finally {
      setBusy(false);
    }
  }

  async function sendEmailCode() {
    const clean = toEmail(email);
    if (!clean) {
      setPhoneError(email.trim() ? t("auth.emailBad") : t("auth.emailMissing"));
      return;
    }
    setPhoneError(null);
    setBusy(true);
    try {
      const res = await requestEmailCode(clean);
      router.push({ pathname: "/(auth)/otp-login", params: { email: clean, sentTo: res.email_masked } });
    } catch (err) {
      setPhoneError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function sendOtp() {
    if (byEmail) {
      await sendEmailCode();
      return;
    }
    const e164 = toIndianE164(phone);
    if (!e164) {
      setPhoneError(t("auth.phoneError"));
      return;
    }
    setPhoneError(null);
    setBusy(true);
    try {
      const res = await requestOtp(e164);
      router.push({ pathname: "/(auth)/otp-login", params: { phone: e164, last4: res.phone_last4 } });
    } catch (err) {
      setPhoneError(isApiError(err, "VALIDATION_ERROR") ? t("auth.phoneInvalid") : friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }

  // A password is reset by email only, so a typed mobile number is not carried over.
  const typed = toEmail(identifier) ?? "";

  const arrow = <ArrowRight color={colors.onPrimary} size={18} />;

  const otpCard = byEmail ? (
    <>
      <TextField
        Icon={Mail}
        label={t("auth.email")}
        value={email}
        onChangeText={(v) => {
          setEmail(v);
          setPhoneError(null);
        }}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        textContentType="emailAddress"
        placeholder="you@example.com"
        returnKeyType="go"
        editable={!busy}
        error={phoneError}
        onSubmitEditing={() => void sendOtp()}
      />
      <Button title={t("auth.sendCode")} iconAfter={arrow} variant="accent" block loading={busy} onPress={() => void sendOtp()} />
    </>
  ) : (
    <>
      <TextField
        Icon={Smartphone}
        label={t("auth.mobile")}
        prefix="+91"
        value={phone}
        onChangeText={(v) => {
          setPhone(v);
          setPhoneError(null);
        }}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        placeholder="98765 43210"
        returnKeyType="go"
        editable={!busy}
        error={phoneError}
        onSubmitEditing={() => void sendOtp()}
      />
      <Button title={t("auth.sendOtp")} iconAfter={arrow} variant="accent" block loading={busy} onPress={() => void sendOtp()} />
    </>
  );

  if (mode === "otp") {
    return (
      <AuthPage
        title={t(byEmail ? "auth.withEmailCode" : "auth.withOtp")}
        body={t(byEmail ? "auth.otpIntroEmail" : "auth.otpIntro")}
        onBack={() => setMode("password")}
      >
        {otpCard}
        <View style={styles.center}>
          <TextLink title={t("auth.withPassword")} disabled={busy} onPress={() => setMode("password")} />
        </View>
      </AuthPage>
    );
  }

  return (
    <AuthPage logo={<Logo size={46} />} title={t("auth.welcomeBack")}>
      <TextField
        Icon={CircleUser}
        label={t("auth.idLabel")}
        value={identifier}
        onChangeText={setIdentifier}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username"
        textContentType="username"
        keyboardType="email-address"
        returnKeyType="next"
        editable={!busy}
        error={idError}
      />
      <View>
        <PasswordField
          Icon={Lock}
          label={t("auth.password")}
          value={password}
          onChangeText={setPassword}
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="go"
          editable={!busy}
          error={error}
          onSubmitEditing={() => void signIn()}
        />
        <View style={styles.forgot}>
          <TextLink
            title={t("auth.forgot")}
            color="amberInk"
            disabled={busy}
            onPress={() => router.push({ pathname: "/(auth)/forgot-password", params: { email: typed } })}
          />
        </View>
      </View>
      <Button title={t("profile.signIn")} iconAfter={arrow} variant="accent" block loading={busy} onPress={() => void signIn()} />
      <View style={styles.or} importantForAccessibility="no-hide-descendants">
        <View style={styles.rule} />
        <Text variant="caption" color="inkMuted">
          {t("auth.or")}
        </Text>
        <View style={styles.rule} />
      </View>
      <Button
        title={t(byEmail ? "auth.withEmailCode" : "auth.withOtp")}
        variant="secondary"
        block
        disabled={busy}
        icon={byEmail ? <Mail size={18} color={colors.ink} /> : <Smartphone size={18} color={colors.ink} />}
        onPress={() => setMode("otp")}
      />
      <View style={styles.signup}>
        <Text variant="body" color="inkMuted">
          {t("auth.newHere")}
        </Text>
        <TextLink title={t("auth.createAccountLink")} disabled={busy} onPress={() => router.push("/(auth)/signup")} />
      </View>
    </AuthPage>
  );
}

const styles = StyleSheet.create({
  forgot: { alignItems: "flex-end" },
  or: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  rule: { flex: 1, height: 1, backgroundColor: colors.border },
  center: { alignItems: "center" },
  signup: { flexDirection: "row", justifyContent: "center", alignItems: "center", flexWrap: "wrap", gap: spacing.xs },
});
