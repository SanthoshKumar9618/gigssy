import React, { useEffect, useState } from "react";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { friendlyMessage, isApiError } from "../../src/api/client";
import { useCodeChannel } from "../../src/api/queries";
import { useSession } from "../../src/auth/SessionContext";
import { countdown, RESEND_AFTER_S } from "../../src/components/CodeBoxes";
import { passwordError, toLoginIdentifier } from "../../src/lib/identifier";
import { Button, PasswordField, Screen, Text, TextField } from "../../src/ui";
import { useT } from "../../src/i18n";

/** Forgot password: a code goes to the account's email (email codes) or mobile, then pick a
 * new password. The server says where it sent it. */
export default function ForgotPasswordScreen() {
  const router = useRouter();
  const { t } = useT();
  const params = useLocalSearchParams<{ identifier?: string }>();
  const { status, forgotPassword, resetPassword } = useSession();
  const [identifier, setIdentifier] = useState(params.identifier ?? "");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const [step, setStep] = useState<"ask" | "reset">("ask");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const channel = useCodeChannel();
  const [sentBy, setSentBy] = useState<string>(channel);

  useEffect(() => {
    if (step !== "reset" || wait <= 0) return;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [step, wait]);

  if (status === "signedIn") return <Redirect href="/(tabs)/feed" />;

  const id = toLoginIdentifier(identifier);

  async function sendCode() {
    if (!id) {
      setError(t("auth.forgotIdError"));
      return;
    }
    setBusy(true);
    setError(null);
    setCodeError(null);
    try {
      setSentBy(await forgotPassword(id));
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
    if (!id) return;
    const pwError = passwordError(
      password,
      id.startsWith("+") ? id : null,
      id.includes("@") ? id : null,
    );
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
      await resetPassword(id, code, password);
      router.replace("/(tabs)/feed");
    } catch (err) {
      if (isApiError(err, "WEAK_PASSWORD")) setError(friendlyMessage(err));
      else {
        setCodeError(friendlyMessage(err));
        setCode("");
      }
    } finally {
      setBusy(false);
    }
  }

  if (step === "reset") {
    return (
      <Screen scroll>
        <Text variant="title">{t("auth.newPasswordTitle")}</Text>
        <Text variant="body" color="inkMuted">
          {t(sentBy === "email" ? "auth.newPasswordIntroEmail" : "auth.newPasswordIntro")}
        </Text>
        <TextField
          label="OTP"
          value={code}
          onChangeText={(v) => setCode(v.replace(/\D/g, ""))}
          keyboardType="number-pad"
          autoComplete={sentBy === "email" ? "one-time-code" : "sms-otp"}
          textContentType="oneTimeCode"
          placeholder={t("auth.codePlaceholder")}
          maxLength={6}
          autoFocus
          hint={t("auth.valid5")}
          error={codeError}
        />
        <PasswordField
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
          disabled={code.length !== 6}
          onPress={() => void reset()}
        />
        <Button
          title={wait > 0 ? t("auth.resendIn", { time: countdown(wait) }) : t("auth.newCode")}
          variant="secondary"
          block
          disabled={wait > 0 || busy}
          onPress={() => void sendCode()}
        />
        {/* The server never says "no such account", so a typo must be easy to correct. */}
        <Button
          title={t("auth.changeDetails")}
          variant="ghost"
          block
          disabled={busy}
          onPress={() => {
            setStep("ask");
            setCode("");
            setError(null);
            setCodeError(null);
            setConfirmError(null);
          }}
        />
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <Text variant="title">{t("auth.forgotTitle")}</Text>
      <Text variant="body" color="inkMuted">
        {t(channel === "email" ? "auth.forgotIntroEmail" : "auth.forgotIntro")}
      </Text>
      <TextField
        label={t("auth.idLabel")}
        value={identifier}
        onChangeText={setIdentifier}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username"
        keyboardType="email-address"
        placeholder={t("auth.idPlaceholder")}
        editable={!busy}
        error={error}
        onSubmitEditing={() => void sendCode()}
      />
      <Button
        title={t("auth.sendCode")}
        block
        loading={busy}
        onPress={() => void sendCode()}
      />
      <Button
        title={t("auth.backToSignIn")}
        variant="ghost"
        block
        disabled={busy}
        onPress={() => router.back()}
      />
    </Screen>
  );
}
