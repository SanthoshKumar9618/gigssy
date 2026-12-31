import React, { useEffect, useState } from "react";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { friendlyMessage, isApiError } from "../../src/api/client";
import { useCodeChannel, useMeta } from "../../src/api/queries";
import { useSession } from "../../src/auth/SessionContext";
import { CODE_LENGTH, CodeBoxes, RESEND_AFTER_S, ResendLink } from "../../src/components/CodeBoxes";
import { SupportContact } from "../../src/components/SupportContact";
import { PageIntro } from "../../src/components/PageIntro";
import { passwordError, toLoginIdentifier } from "../../src/lib/identifier";
import { colors, radii, spacing } from "../../src/theme/tokens";
import { BottomBar, Button, PasswordField, Screen, Text, TextField, TextLink } from "../../src/ui";
import { ArrowRight, Lock, ShieldCheck } from "../../src/ui/icons";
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
  const support = useMeta().data?.support;
  const hasSupport = !!(support?.email || support?.phone);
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
        if (!(isApiError(err) && err.transient)) setCode(""); // no connection: the code is still good
      }
    } finally {
      setBusy(false);
    }
  }

  if (step === "reset") {
    return (
      <View style={styles.page}>
        <Screen scroll edges={[]}>
          <PageIntro
            Icon={Lock}
            title={t("auth.newPasswordTitle")}
            body={t(sentBy === "email" ? "auth.newPasswordIntroEmail" : "auth.newPasswordIntro")}
          />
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
              title={t("auth.changeDetails")}
              disabled={busy}
              onPress={() => {
                setStep("ask");
                setCode("");
                setError(null);
                setCodeError(null);
                setConfirmError(null);
              }}
            />
          </View>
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
        </Screen>
        <BottomBar>
          <Button
            title={t("auth.saveSignIn")}
            block
            loading={busy}
            disabled={code.length !== CODE_LENGTH}
            onPress={() => void reset()}
          />
        </BottomBar>
      </View>
    );
  }

  return (
    <View style={styles.page}>
      <Screen scroll edges={[]}>
        <PageIntro
          Icon={Lock}
          title={t("auth.forgotTitle")}
          body={t(channel === "email" ? "auth.forgotIntroEmail" : "auth.forgotIntro")}
        />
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
        <View style={styles.note}>
          <ShieldCheck color={colors.tealInk} size={18} />
          <Text variant="caption" color="tealInk" style={styles.flex}>
            {t("auth.forgotNote")}
          </Text>
        </View>
        {hasSupport ? (
          <>
            <Text variant="caption" color="inkMuted">
              {t("contact.lostBoth")}
            </Text>
            <SupportContact />
          </>
        ) : null}
      </Screen>
      <BottomBar>
        <Button
          title={t("auth.sendCode")}
          block
          loading={busy}
          iconAfter={<ArrowRight color={colors.onPrimary} size={18} />}
          onPress={() => void sendCode()}
        />
        <Button title={t("auth.backToSignIn")} variant="ghost" block disabled={busy} onPress={() => router.back()} />
      </BottomBar>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  links: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: spacing.md },
  note: {
    flexDirection: "row",
    gap: spacing.sm + 2,
    padding: 14,
    borderRadius: radii.button,
    backgroundColor: colors.tealSoft,
  },
});
