import React, { useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { friendlyMessage, isApiError } from "../../src/api/client";
import { useSession } from "../../src/auth/SessionContext";
import {
  PASSWORD_HINT,
  passwordError,
  toEmail,
} from "../../src/lib/identifier";
import { toIndianE164 } from "../../src/lib/phone";
import { Button, PasswordField, Screen, Text, TextField } from "../../src/ui";

type Errors = Partial<
  Record<"name" | "phone" | "email" | "password" | "code" | "form", string>
>;

/** New account: name, mobile, email, password -> SMS code proves the number. */
export default function SignUpScreen() {
  const router = useRouter();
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
      next.name = "Enter your name (at least 2 letters).";
    if (!e164) next.phone = "Enter a 10-digit Indian mobile number.";
    if (!email.trim()) next.email = "Enter your email address.";
    else if (!cleanEmail)
      next.email =
        "That email address doesn't look right (like name@gmail.com).";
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
        <Text variant="title">Confirm your number</Text>
        <TextField
          label="OTP"
          value={code}
          onChangeText={(v) => setCode(v.replace(/\D/g, ""))}
          keyboardType="number-pad"
          autoComplete="sms-otp"
          textContentType="oneTimeCode"
          placeholder="6-digit code"
          maxLength={6}
          autoFocus
          hint={`Sent to the number ending ${sentTo}. Valid for 5 minutes.`}
          error={errors.code ?? errors.form}
        />
        {exists ? (
          <Button
            title="Go to sign in"
            block
            onPress={() => router.replace("/(auth)/login")}
          />
        ) : (
          <Button
            title="Create account"
            block
            loading={busy}
            disabled={code.length !== 6}
            onPress={() => void create()}
          />
        )}
        <Button
          title="Change details"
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
      <Text variant="title">Create your account</Text>
      <Text variant="body" color="inkMuted">
        We'll text a code to confirm your mobile number.
      </Text>
      <TextField
        label="Your name"
        value={name}
        onChangeText={setName}
        autoComplete="name"
        textContentType="name"
        placeholder="Asha Verma"
        editable={!busy}
        error={errors.name}
      />
      <TextField
        label="Mobile number"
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
        label="Email"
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
        hint="Lets you sign in with your email too."
      />
      <PasswordField
        label="Password"
        value={password}
        onChangeText={setPassword}
        autoComplete="new-password"
        textContentType="newPassword"
        editable={!busy}
        error={errors.password}
        hint={`${PASSWORD_HINT}. Capitals count.`}
        onSubmitEditing={() => void sendCode()}
      />
      <Button
        title="Send code"
        block
        loading={busy}
        onPress={() => void sendCode()}
      />
      <Button
        title="I already have an account"
        variant="ghost"
        block
        disabled={busy}
        onPress={() => router.replace("/(auth)/login")}
      />
    </Screen>
  );
}
