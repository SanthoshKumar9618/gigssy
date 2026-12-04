import React, { useState } from "react";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { friendlyMessage, isApiError } from "../../src/api/client";
import { useSession } from "../../src/auth/SessionContext";
import {
  PASSWORD_HINT,
  passwordError,
  toLoginIdentifier,
} from "../../src/lib/identifier";
import { Button, PasswordField, Screen, Text, TextField } from "../../src/ui";

/** Forgot password: a code goes to the account's mobile, then pick a new password. */
export default function ForgotPasswordScreen() {
  const router = useRouter();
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
      setError("Enter your 10-digit mobile number or your email address.");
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
        <Text variant="title">Set a new password</Text>
        <Text variant="body" color="inkMuted">
          If an account matches, we've texted a 6-digit code to its mobile
          number. Other devices will be signed out.
        </Text>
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
          hint="Valid for 5 minutes."
          error={codeError}
        />
        <PasswordField
          label="New password"
          value={password}
          onChangeText={setPassword}
          autoComplete="new-password"
          textContentType="newPassword"
          editable={!busy}
          error={error}
          hint={`${PASSWORD_HINT}. Capitals count.`}
        />
        <Button
          title="Save and sign in"
          block
          loading={busy}
          disabled={code.length !== 6}
          onPress={() => void reset()}
        />
        <Button
          title="Send a new code"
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
      <Text variant="title">Forgot password</Text>
      <Text variant="body" color="inkMuted">
        Enter the mobile number or email of your account. We'll text a code to
        its mobile number.
      </Text>
      <TextField
        label="Mobile number or email"
        value={identifier}
        onChangeText={setIdentifier}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username"
        keyboardType="email-address"
        placeholder="98765 43210 or you@example.com"
        editable={!busy}
        error={error}
        onSubmitEditing={() => void sendCode()}
      />
      <Button
        title="Send code"
        block
        loading={busy}
        onPress={() => void sendCode()}
      />
      <Button
        title="Back to sign in"
        variant="ghost"
        block
        disabled={busy}
        onPress={() => router.back()}
      />
    </Screen>
  );
}
