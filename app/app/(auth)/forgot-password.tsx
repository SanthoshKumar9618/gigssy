import React, { useState } from "react";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { friendlyMessage, isApiError } from "../../src/api/client";
import { useSession } from "../../src/auth/SessionContext";
import { passwordError, toLoginIdentifier } from "../../src/lib/identifier";
import { Button, PasswordField, Screen, Text, TextField } from "../../src/ui";
import { useT } from "../../src/i18n";

/** Forgot password: a code goes to the account's mobile, then pick a new password. */
export default function ForgotPasswordScreen() {
  const router = useRouter();
  const { t } = useT();
  const params = useLocalSearchParams<{ identifier?: string }>();
  const { status, forgotPassword, resetPassword } = useSession();
  const [identifier, setIdentifier] = useState(params.identifier ?? "");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<"ask" | "reset">("ask");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);

  if (status === "signedIn") return <Redirect href="/(tabs)/feed" />;

  const id = toLoginIdentifier(identifier);

  async function sendCode() {
    if (!id) {
      setError(t("auth.forgotIdError"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await forgotPassword(id);
      setStep("reset");
    } catch (err) {
      setError(friendlyMessage(err));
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
    if (pwError) {
      setError(pwError);
      return;
    }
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
          {t("auth.newPasswordIntro")}
        </Text>
        <TextField
          label="OTP"
          value={code}
          onChangeText={(v) => setCode(v.replace(/\D/g, ""))}
          keyboardType="number-pad"
          autoComplete="sms-otp"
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
        <Button
          title={t("auth.saveSignIn")}
          block
          loading={busy}
          disabled={code.length !== 6}
          onPress={() => void reset()}
        />
        <Button
          title={t("auth.newCode")}
          variant="ghost"
          block
          disabled={busy}
          onPress={() => void sendCode()}
        />
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <Text variant="title">{t("auth.forgotTitle")}</Text>
      <Text variant="body" color="inkMuted">
        {t("auth.forgotIntro")}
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
