import React, { useEffect, useState } from "react";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { friendlyMessage, isApiError } from "../../src/api/client";
import { useMeta } from "../../src/api/queries";
import { useSession } from "../../src/auth/SessionContext";
import { CODE_LENGTH, CodeBoxes, RESEND_AFTER_S, ResendLink } from "../../src/components/CodeBoxes";
import { SupportContact } from "../../src/components/SupportContact";
import { AuthPage } from "../../src/components/AuthPage";
import { passwordError, toEmail } from "../../src/lib/identifier";
import { colors, spacing } from "../../src/theme/tokens";
import { Button, PasswordField, Text, TextField, TextLink } from "../../src/ui";
import { ArrowRight, Lock, Mail } from "../../src/ui/icons";
import { useT } from "../../src/i18n";

/** Forgot password: email -> the code we emailed + the new password twice. Email only, never the
 * mobile number (owner, 1 Jan 2027: no SMS until DLT is approved). */
export default function ForgotPasswordScreen() {
  const router = useRouter();
  const { t } = useT();
  const params = useLocalSearchParams<{ email?: string }>();
  const { status, forgotPassword, resetPassword } = useSession();
  const [typed, setTyped] = useState(params.email ?? "");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const [step, setStep] = useState<"ask" | "reset">("ask");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const support = useMeta().data?.support;
  const hasSupport = !!(support?.email || support?.phone);

  useEffect(() => {
    if (step !== "reset" || wait <= 0) return;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [step, wait]);

  if (status === "signedIn") return <Redirect href="/(tabs)/feed" />;

  const email = toEmail(typed);

  async function sendCode() {
    if (!email) {
      setError(t(typed.trim() ? "auth.emailBad" : "auth.emailMissing"));
      return;
    }
    setBusy(true);
    setError(null);
    setCodeError(null);
    try {
      await forgotPassword(email);
      setCode("");
      setWait(RESEND_AFTER_S);
      setStep("reset");
    } catch (err) {
      // "Send a new code" failed: say it next to the code, not under the password.
      (step === "reset" ? setCodeError : setError)(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    if (!email) return;
    const pwError = passwordError(password, null, email);
    const mismatch = !confirm
      ? t("auth.confirmMissing")
      : confirm !== password
        ? t("auth.confirmMismatch")
        : null;
    setError(pwError);
    setConfirmError(mismatch);
    if (pwError || mismatch) return;
    setBusy(true);
    setError(null);
    setCodeError(null);
    try {
      await resetPassword(email, code, password);
      router.replace("/(tabs)/feed");
    } catch (err) {
      if (isApiError(err, "WEAK_PASSWORD")) setError(friendlyMessage(err));
      else {
        setCodeError(friendlyMessage(err));
        if (!(isApiError(err) && err.transient)) setCode(""); // no connection: the code is still good
      }
    } finally {
      setBusy(false);
    }
  }

  function changeEmail() {
    setStep("ask");
    setCode("");
    setError(null);
    setCodeError(null);
    setConfirmError(null);
  }

  if (step === "reset") {
    return (
      <AuthPage title={t("auth.newPasswordTitle")} body={t("auth.newPasswordIntroEmail")} onBack={changeEmail}>
          <CodeBoxes value={code} onChange={setCode} label="OTP" error={!!codeError} editable={!busy} />
          {codeError ? (
            <Text variant="caption" color="coralInk" role="alert">
              {codeError}
            </Text>
          ) : (
            <Text variant="caption" color="inkMuted">
              {t("auth.valid5")}
            </Text>
          )}
          <View style={styles.links}>
            <ResendLink wait={wait} busy={busy} onPress={() => void sendCode()} />
            {/* The server never says "no such account", so a typo must be easy to correct. */}
            <TextLink
              title={t("auth.changeEmail")}
              disabled={busy}
              onPress={changeEmail}
            />
          </View>
          <PasswordField
            Icon={Lock}
            label={t("auth.newPassword")}
            value={password}
            onChangeText={setPassword}
            autoComplete="new-password"
            textContentType="newPassword"
            editable={!busy}
            error={error}
            hint={t("auth.passwordHint")}
          />
          <PasswordField
            Icon={Lock}
            label={t("auth.confirmPassword")}
            value={confirm}
            onChangeText={setConfirm}
            autoComplete="new-password"
            textContentType="newPassword"
            editable={!busy}
            error={confirmError}
          />
          <Button
            title={t("auth.saveSignIn")}
            block
            loading={busy}
            disabled={code.length !== CODE_LENGTH}
            onPress={() => void reset()}
          />
      </AuthPage>
    );
  }

  return (
    <AuthPage title={t("auth.forgotTitle")} body={t("auth.otpIntroEmail")} onBack={() => router.back()}>
      <TextField
        Icon={Mail}
        label={t("auth.email")}
        value={typed}
        onChangeText={(v) => {
          setTyped(v);
          setError(null);
        }}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        textContentType="emailAddress"
        keyboardType="email-address"
        placeholder="you@example.com"
        returnKeyType="go"
        editable={!busy}
        error={error}
        onSubmitEditing={() => void sendCode()}
      />
      <Button
        title={t("auth.sendCode")}
        block
        loading={busy}
        iconAfter={<ArrowRight color={colors.onPrimary} size={18} />}
        onPress={() => void sendCode()}
      />
      {hasSupport ? (
        <View style={styles.support}>
          <Text variant="caption" color="inkMuted">
            {t("auth.noEmail")}
          </Text>
          <SupportContact />
        </View>
      ) : null}
    </AuthPage>
  );
}

const styles = StyleSheet.create({
  links: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: spacing.md },
  support: { gap: spacing.sm, marginTop: spacing.md },
});
