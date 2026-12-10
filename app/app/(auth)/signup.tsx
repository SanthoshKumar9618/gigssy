import React, { useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { friendlyMessage, isApiError } from "../../src/api/client";
import { useSession } from "../../src/auth/SessionContext";
import { passwordError, toEmail } from "../../src/lib/identifier";
import { toIndianE164 } from "../../src/lib/phone";
import { Button, PasswordField, Screen, Text, TextField } from "../../src/ui";
import { useT } from "../../src/i18n";

type Errors = Partial<
  Record<"name" | "phone" | "email" | "password" | "code" | "form", string>
>;

/** New account: name, mobile, email, password -> SMS code proves the number. */
export default function SignUpScreen() {
  const router = useRouter();
  const { t } = useT();
  const { status, requestOtp, signUp } = useSession();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"details" | "code">("details");
  const [sentTo, setSentTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [exists, setExists] = useState(false);

  if (status === "signedIn") return <Redirect href="/(tabs)/feed" />;

  const e164 = toIndianE164(phone);
  const cleanEmail = toEmail(email);

  function check(): boolean {
    const next: Errors = {};
    if (name.trim().length < 2)
      next.name = t("auth.nameShort");
    if (!e164) next.phone = t("auth.phoneError");
    if (!email.trim()) next.email = t("auth.emailMissing");
    else if (!cleanEmail)
      next.email = t("auth.emailBad");
    const pwError = passwordError(password, e164, cleanEmail);
    if (pwError) next.password = pwError;
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function sendCode() {
    if (!check() || !e164) return;
    setBusy(true);
    try {
      const res = await requestOtp(e164);
      setSentTo(res.phone_last4);
      setStep("code");
    } catch (err) {
      setErrors({ phone: friendlyMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    if (!e164 || !cleanEmail) return;
    setBusy(true);
    setErrors({});
    setExists(false);
    try {
      await signUp({
        phoneE164: e164,
        code,
        password,
        displayName: name.trim(),
        email: cleanEmail,
      });
      router.replace("/(tabs)/feed");
    } catch (err) {
      const message = friendlyMessage(err);
      if (isApiError(err, "WEAK_PASSWORD")) {
        // Checked before the code is used up; fix it and send again.
        setStep("details");
        setErrors({ password: message });
      } else if (
        isApiError(err, "EMAIL_TAKEN") ||
        isApiError(err, "INVALID_EMAIL")
      ) {
        setStep("details");
        setErrors({ email: message });
      } else if (isApiError(err, "ACCOUNT_EXISTS")) {
        setExists(true);
        setErrors({ form: message });
      } else {
        setErrors({ code: message });
        setCode("");
      }
    } finally {
      setBusy(false);
    }
  }

  if (step === "code") {
    return (
      <Screen scroll>
        <Text variant="title">{t("auth.confirmNumber")}</Text>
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
          hint={t("auth.sentTo", { last4: sentTo })}
          error={errors.code ?? errors.form}
        />
        {exists ? (
          <Button
            title={t("auth.goToSignIn")}
            block
            onPress={() => router.replace("/(auth)/login")}
          />
        ) : (
          <Button
            title={t("auth.createAccount")}
            block
            loading={busy}
            disabled={code.length !== 6}
            onPress={() => void create()}
          />
        )}
        <Button
          title={t("auth.changeDetails")}
          variant="ghost"
          block
          disabled={busy}
          onPress={() => {
            setStep("details");
            setCode("");
            setErrors({});
            setExists(false);
          }}
        />
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <Text variant="title">{t("auth.signupTitle")}</Text>
      <Text variant="body" color="inkMuted">
        {t("auth.signupIntro")}
      </Text>
      <TextField
        label={t("auth.yourName")}
        value={name}
        onChangeText={setName}
        autoComplete="name"
        textContentType="name"
        placeholder="Asha Verma"
        editable={!busy}
        error={errors.name}
      />
      <TextField
        label={t("auth.mobile")}
        value={phone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        placeholder="98765 43210"
        editable={!busy}
        error={errors.phone}
        hint="10 digits. +91 is optional."
      />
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
        error={errors.email}
        hint={t("auth.emailHint")}
      />
      <PasswordField
        label={t("auth.password")}
        value={password}
        onChangeText={setPassword}
        autoComplete="new-password"
        textContentType="newPassword"
        editable={!busy}
        error={errors.password}
        hint={t("auth.passwordHint")}
        onSubmitEditing={() => void sendCode()}
      />
      <Button
        title={t("auth.sendCode")}
        block
        loading={busy}
        onPress={() => void sendCode()}
      />
      <Button
        title={t("auth.haveAccount")}
        variant="ghost"
        block
        disabled={busy}
        onPress={() => router.replace("/(auth)/login")}
      />
    </Screen>
  );
}
