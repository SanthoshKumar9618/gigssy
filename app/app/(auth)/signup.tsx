import React, { useEffect, useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { friendlyMessage, isApiError } from "../../src/api/client";
import { useCodeChannel } from "../../src/api/queries";
import { useSession } from "../../src/auth/SessionContext";
import { countdown, RESEND_AFTER_S } from "../../src/components/CodeBoxes";
import { passwordError, toEmail } from "../../src/lib/identifier";
import { toIndianE164 } from "../../src/lib/phone";
import { Button, PasswordField, Screen, Text, TextField } from "../../src/ui";
import { useT } from "../../src/i18n";

type Errors = Partial<
  Record<"name" | "phone" | "email" | "password" | "confirm" | "code" | "form", string>
>;

/**
 * New account: name, email, mobile, password twice, then a code. With email codes (12 Dec 2026,
 * until SMS DLT is approved) the code goes to the email and proves it; the mobile number is
 * stored without a check. With SMS codes it is texted and proves the number.
 * Afterwards the tabs send a new account through terms -> /onboarding (photo, city) -> KYC.
 */
export default function SignUpScreen() {
  const router = useRouter();
  const { t } = useT();
  const { status, requestOtp, requestEmailCode, signUp } = useSession();
  const channel = useCodeChannel();
  const byEmail = channel === "email";
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"details" | "code">("details");
  const [sentTo, setSentTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [exists, setExists] = useState(false);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (step !== "code" || wait <= 0) return;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [step, wait]);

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
    if (!confirm) next.confirm = t("auth.confirmMissing");
    else if (confirm !== password) next.confirm = t("auth.confirmMismatch");
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function sendCode() {
    if (!check() || !e164 || !cleanEmail) return;
    setBusy(true);
    try {
      if (byEmail) {
        const res = await requestEmailCode(cleanEmail);
        setSentTo(res.email_masked);
      } else {
        const res = await requestOtp(e164);
        setSentTo(res.phone_last4);
      }
      setCode("");
      setErrors({});
      setWait(RESEND_AFTER_S);
      setStep("code");
    } catch (err) {
      // "Send a new code" failed: say it here, next to the code field.
      if (step === "code") setErrors({ code: friendlyMessage(err) });
      else setErrors(byEmail ? { email: friendlyMessage(err) } : { phone: friendlyMessage(err) });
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
      } else if (isApiError(err, "PHONE_TAKEN")) {
        // Checked before the code is used up: fix the number, the same code still works.
        setStep("details");
        setErrors({ phone: message });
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
        <Text variant="title">{t(byEmail ? "auth.confirmEmail" : "auth.confirmNumber")}</Text>
        <TextField
          label="OTP"
          value={code}
          onChangeText={(v) => setCode(v.replace(/\D/g, ""))}
          keyboardType="number-pad"
          autoComplete={byEmail ? "one-time-code" : "sms-otp"}
          textContentType="oneTimeCode"
          placeholder={t("auth.codePlaceholder")}
          maxLength={6}
          autoFocus
          hint={
            byEmail
              ? `${t("auth.sentToEmail", { email: sentTo })} ${t("auth.emailFill")}`
              : t("auth.sentTo", { last4: sentTo })
          }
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
        {exists ? null : (
          <Button
            title={wait > 0 ? t("auth.resendIn", { time: countdown(wait) }) : t("auth.resend")}
            variant="secondary"
            block
            disabled={wait > 0 || busy}
            onPress={() => void sendCode()}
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
        {t(byEmail ? "auth.signupIntroEmail" : "auth.signupIntro")}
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
        hint={t(byEmail ? "auth.emailHintCode" : "auth.emailHint")}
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
        hint={byEmail ? t("auth.phoneHintUnchecked") : "10 digits. +91 is optional."}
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
      />
      <PasswordField
        label={t("auth.confirmPassword")}
        value={confirm}
        onChangeText={setConfirm}
        autoComplete="new-password"
        textContentType="newPassword"
        editable={!busy}
        error={errors.confirm}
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
