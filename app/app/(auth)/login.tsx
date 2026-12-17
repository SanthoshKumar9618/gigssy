import React, { useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { friendlyMessage, isApiError } from "../../src/api/client";
import { useCodeChannel } from "../../src/api/queries";
import { useSession } from "../../src/auth/SessionContext";
import { toEmail, toLoginIdentifier } from "../../src/lib/identifier";
import { toIndianE164 } from "../../src/lib/phone";
import { colors, radii, spacing } from "../../src/theme/tokens";
import { Button, HeroGradient, Logo, OfflineBanner, PasswordField, Text, TextField, TextLink } from "../../src/ui";
import { KeyRound, Mail, ShieldCheck, Smartphone } from "../../src/ui/icons";
import { useT } from "../../src/i18n";

/**
 * Sign in. U4 (11 Dec 2026): the mobile number + "Send OTP" comes first (most people have no
 * password yet); mobile-or-email + password is one tap away, unchanged. While codes go by
 * email (12 Dec 2026), the code card asks for the account's email instead of the mobile.
 */
export default function LoginScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const { status, signInWithPassword, requestOtp, requestEmailCode } = useSession();
  const byEmail = useCodeChannel() === "email";
  const [email, setEmail] = useState("");
  const [mode, setMode] = useState<"otp" | "password">("otp");
  const [phone, setPhone] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [idError, setIdError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  const typed = toLoginIdentifier(identifier) ?? "";

  const otpCard = byEmail ? (
    <>
      <TextField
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
        hint={t("auth.otpIntroEmail")}
        onSubmitEditing={() => void sendOtp()}
      />
      <Button title={t("auth.sendCode")} variant="accent" block loading={busy} onPress={() => void sendOtp()} />
    </>
  ) : (
    <>
      <TextField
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
      <Button title={t("auth.sendOtp")} variant="accent" block loading={busy} onPress={() => void sendOtp()} />
    </>
  );

  return (
    <KeyboardAvoidingView
      style={styles.fill}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        style={styles.fill}
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + spacing.xl }]}
        keyboardShouldPersistTaps="handled"
      >
        {/* Brand header (Visual system v3): the logo on the soft peach panel. */}
        <HeroGradient style={[styles.hero, { paddingTop: insets.top + spacing.xl }]}>
          <Logo size={52} />
          <Text variant="display" style={styles.heroTitle} role="heading">
            {t("auth.welcomeBack")}
          </Text>
          <Text variant="body" color="inkMuted">
            {t("auth.heroSub")}
          </Text>
        </HeroGradient>

        <View style={styles.card}>
          <OfflineBanner />
          {mode === "otp" ? (
            otpCard
          ) : (
            <>
              <TextField
                label={t("auth.idLabel")}
                value={identifier}
                onChangeText={setIdentifier}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="username"
                textContentType="username"
                keyboardType="email-address"
                returnKeyType="next"
                placeholder={t("auth.idPlaceholder")}
                editable={!busy}
                error={idError}
              />
              <PasswordField
                label={t("auth.password")}
                value={password}
                onChangeText={setPassword}
                autoComplete="current-password"
                textContentType="password"
                returnKeyType="go"
                placeholder={t("auth.passwordPlaceholder")}
                editable={!busy}
                error={error}
                onSubmitEditing={() => void signIn()}
              />
              <View style={styles.forgot}>
                <TextLink
                  title={t("auth.forgot")}
                  disabled={busy}
                  onPress={() =>
                    router.push({ pathname: "/(auth)/forgot-password", params: { identifier: typed } })
                  }
                />
              </View>
              <Button title={t("profile.signIn")} variant="accent" block loading={busy} onPress={() => void signIn()} />

            </>
          )}

          <View style={styles.or} importantForAccessibility="no-hide-descendants">
            <View style={styles.rule} />
            <Text variant="caption" color="inkMuted">
              {t("auth.or")}
            </Text>
            <View style={styles.rule} />
          </View>

          {mode === "otp" ? (
            <Button
              title={t("auth.withPassword")}
              variant="secondary"
              block
              disabled={busy}
              icon={<KeyRound size={18} color={colors.ink} />}
              onPress={() => setMode("password")}
            />
          ) : (
            <Button
              title={t(byEmail ? "auth.withEmailCode" : "auth.withOtp")}
              variant="secondary"
              block
              disabled={busy}
              icon={
                byEmail ? (
                  <Mail size={18} color={colors.ink} />
                ) : (
                  <Smartphone size={18} color={colors.ink} />
                )
              }
              onPress={() => setMode("otp")}
            />
          )}
        </View>

        <View style={styles.footer}>
          <View style={styles.signup}>
            <Text variant="body" color="inkMuted">
              {t("auth.newHere")}
            </Text>
            <TextLink
              title={t("auth.createAccountLink")}
              disabled={busy}
              onPress={() => router.push("/(auth)/signup")}
            />
          </View>
          <View style={styles.trust}>
            <ShieldCheck size={16} color={colors.tealInk} />
            <Text variant="caption" color="inkMuted" style={styles.trustText}>
              {t("auth.trust")}
            </Text>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.paper },
  scroll: { flexGrow: 1 },
  hero: {
    borderBottomLeftRadius: radii.xl,
    borderBottomRightRadius: radii.xl,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl + spacing.lg, // room for the card to overlap
    gap: spacing.sm,
  },
  heroTitle: { marginTop: spacing.lg },
  card: {
    marginTop: -spacing.xxl,
    marginHorizontal: spacing.md,
    padding: spacing.lg,
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radii.card + 4, // shadow only, no border
    shadowColor: colors.ink,
    shadowOpacity: 0.1,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 4,
  },
  forgot: { alignItems: "flex-end", marginTop: -spacing.xs },
  or: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  rule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.borderStrong },
  footer: { paddingHorizontal: spacing.lg, paddingTop: spacing.xl, gap: spacing.lg },
  signup: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    flexWrap: "wrap",
    gap: spacing.xs,
  },
  trust: { flexDirection: "row", gap: spacing.sm, alignItems: "flex-start" },
  trustText: { flex: 1 },
});
