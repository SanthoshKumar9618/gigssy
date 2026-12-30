import React, { useEffect, useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { friendlyMessage, isApiError } from "../../src/api/client";
import { useCodeChannel, useSignUpCodesToBoth } from "../../src/api/queries";
import { useSession } from "../../src/auth/SessionContext";
import { CODE_LENGTH, CodeBoxes, RESEND_AFTER_S, ResendLink } from "../../src/components/CodeBoxes";
import { PageIntro } from "../../src/components/PageIntro";
import { passwordError, toEmail } from "../../src/lib/identifier";
import { toIndianE164 } from "../../src/lib/phone";
import { colors, spacing } from "../../src/theme/tokens";
import { Badge, BottomBar, Button, PasswordField, Screen, Text, TextField, TextLink } from "../../src/ui";
import { ArrowRight, Mail, Smartphone } from "../../src/ui/icons";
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
  const toBoth = useSignUpCodesToBoth();
  const byEmail = !toBoth && channel === "email";
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"details" | "code">("details");
  /** Where the codes went; only what was really sent. */
  const [sent, setSent] = useState<{ last4?: string; email?: string }>({});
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
      if (toBoth) {
        // Two codes, either is enough: go on if at least one is on its way.
        const [sms, mail] = await Promise.allSettled([requestOtp(e164), requestEmailCode(cleanEmail)]);
        if (sms.status === "rejected" && mail.status === "rejected") throw sms.reason;
        setSent({
          last4: sms.status === "fulfilled" ? sms.value.phone_last4 : undefined,
          email: mail.status === "fulfilled" ? mail.value.email_masked : undefined,
        });
      } else if (byEmail) {
        setSent({ email: (await requestEmailCode(cleanEmail)).email_masked });
      } else {
        setSent({ last4: (await requestOtp(e164)).phone_last4 });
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
        if (!(isApiError(err) && err.transient)) setCode(""); // no connection: the code is still good
      }
    } finally {
      setBusy(false);
    }
  }

  if (step === "code") {
    return (
      <View style={styles.page}>
        <Screen scroll edges={[]}>
          <PageIntro
            Icon={sent.last4 ? Smartphone : Mail}
            title={t(sent.last4 && sent.email ? "auth.enterCode" : sent.last4 ? "auth.confirmNumber" : "auth.confirmEmail")}
            body={
              sent.last4 && sent.email
                ? `${t("auth.sentToBoth", { last4: sent.last4, email: sent.email })} ${t("auth.eitherCode")}`
                : sent.last4
                  ? t("auth.sentTo", { last4: sent.last4 })
                  : `${t("auth.sentToEmail", { email: sent.email ?? "" })} ${t("auth.emailFill")}`
            }
          />
          <CodeBoxes value={code} onChange={setCode} label="OTP" error={!!errors.code} editable={!busy} />
          {(errors.code ?? errors.form) ? (
            <Text variant="caption" color="coralInk" role="alert">
              {errors.code ?? errors.form}
            </Text>
          ) : null}
          <View style={styles.links}>
            {exists ? null : <ResendLink wait={wait} busy={busy} onPress={() => void sendCode()} />}
            <TextLink
              title={t("auth.changeDetails")}
              disabled={busy}
              onPress={() => {
                setStep("details");
                setCode("");
                setErrors({});
                setExists(false);
              }}
            />
          </View>
        </Screen>
        <BottomBar>
          {exists ? (
            <Button title={t("auth.goToSignIn")} block onPress={() => router.replace("/(auth)/login")} />
          ) : (
            <Button
              title={t("auth.createAccount")}
              block
              loading={busy}
              disabled={code.length !== CODE_LENGTH}
              onPress={() => void create()}
            />
          )}
        </BottomBar>
      </View>
    );
  }

  return (
    <View style={styles.page}>
      <Screen scroll edges={[]}>
        <Badge label={t("auth.step", { n: 1, total: 3 })} tone="amber" />
        <PageIntro title={t("auth.signupTitle")} body={t(toBoth ? "auth.signupIntroBoth" : byEmail ? "auth.signupIntroEmail" : "auth.signupIntro")} />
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
          prefix="+91"
          value={phone}
          onChangeText={setPhone}
          keyboardType="phone-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
          placeholder="98765 43210"
          editable={!busy}
          error={errors.phone}
          hint={byEmail ? t("auth.phoneHintUnchecked") : undefined}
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
          hint={t(byEmail || toBoth ? "auth.emailHintCode" : "auth.emailHint")}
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
      </Screen>
      <BottomBar>
        <Button
          title={t("auth.sendCode")}
          block
          iconAfter={<ArrowRight color={colors.onPrimary} size={18} />}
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
      </BottomBar>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  links: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: spacing.md },
});
