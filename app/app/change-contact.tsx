import React, { useEffect, useState } from "react";
import { type Href, useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { friendlyMessage, isApiError } from "../src/api/client";
import { useCodeChannel, useContact, useSignUpCodesToBoth } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { useSession } from "../src/auth/SessionContext";
import { CODE_LENGTH, CodeBoxes, RESEND_AFTER_S, ResendLink } from "../src/components/CodeBoxes";
import { PageIntro } from "../src/components/PageIntro";
import { PageNotice } from "../src/components/PageNotice";
import { useT } from "../src/i18n";
import { toEmail } from "../src/lib/identifier";
import { toIndianE164 } from "../src/lib/phone";
import { colors, spacing } from "../src/theme/tokens";
import { BottomBar, Button, ErrorState, LoadingState, PasswordField, Screen, Text, TextField, TextLink } from "../src/ui";
import { CircleCheck, Lock, Mail, Smartphone } from "../src/ui/icons";

/**
 * Settings -> Mobile number / Email (A4). A code goes to the NEW one; the password shows it is
 * really the owner of the account. Afterwards this phone stays signed in, the others don't.
 */
export default function ChangeContactScreen() {
  const byPhone = useLocalSearchParams<{ what?: string }>().what !== "email";
  const router = useRouter();
  const { t } = useT();
  const contact = useContact();
  const { requestOtp, requestEmailCode, changePhone, changeEmail } = useSession();
  // A number can only be proved by SMS; the server says which kind of code it can send.
  const smsOn = useSignUpCodesToBoth();
  const canText = useCodeChannel() !== "email" || smsOn;
  const [value, setValue] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"ask" | "code" | "done">("ask");
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [taken, setTaken] = useState(false);

  useEffect(() => {
    if (step !== "code" || wait <= 0) return;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [step, wait]);

  const back = () => (router.canGoBack() ? router.back() : router.replace("/settings"));

  // First: the change signs in again, which empties the cache and would show "Loading" here.
  if (step === "done") {
    return (
      <View style={styles.page}>
        <Screen scroll edges={[]}>
          <PageNotice
            Icon={CircleCheck}
            tone="teal"
            title={t(byPhone ? "contact.phoneDone" : "contact.emailDone")}
            body={t("contact.note")}
          />
        </Screen>
        <BottomBar>
          <Button title={t("report.done")} block onPress={back} />
        </BottomBar>
      </View>
    );
  }
  if (step === "ask" && contact.isPending) return <LoadingState label={t("common.loading")} />;
  if (step === "ask" && failedToLoad(contact)) {
    return <ErrorState message={friendlyMessage(contact.error)} onRetry={() => void contact.refetch()} />;
  }
  if (contact.data?.has_password === false) {
    return (
      <Screen scroll edges={[]}>
        <PageNotice Icon={Lock} tone="amber" title={t("contact.passwordTitle")} body={t(contact.data.email_masked ? "contact.passwordBodyEmail" : "contact.passwordBody")} />
      </Screen>
    );
  }
  if (byPhone && !canText) {
    return (
      <Screen scroll edges={[]}>
        <PageNotice Icon={Smartphone} tone="amber" title={t("contact.offTitle")} body={t("contact.offBody")} />
      </Screen>
    );
  }

  const target = byPhone ? toIndianE164(value) : toEmail(value);

  async function sendCode() {
    if (!target) {
      setError(t(byPhone ? "auth.phoneError" : value.trim() ? "auth.emailBad" : "auth.emailMissing"));
      return;
    }
    setBusy(true);
    setError(null);
    setCodeError(null);
    try {
      await (byPhone ? requestOtp(target) : requestEmailCode(target));
      setCode("");
      setTaken(false);
      setWait(RESEND_AFTER_S);
      setStep("code");
    } catch (err) {
      (step === "code" ? setCodeError : setError)(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!target) return;
    if (!password) {
      setPasswordError(t("auth.passwordMissing"));
      return;
    }
    setBusy(true);
    setCodeError(null);
    setPasswordError(null);
    try {
      await (byPhone ? changePhone : changeEmail)(target, code, password);
      setStep("done");
    } catch (err) {
      if (isApiError(err, "WRONG_PASSWORD") || isApiError(err, "LOGIN_LOCKED")) setPasswordError(friendlyMessage(err));
      else {
        setCodeError(friendlyMessage(err));
        setTaken(isApiError(err, "PHONE_TAKEN"));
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
            Icon={byPhone ? Smartphone : Mail}
            title={t("auth.codeTitle")}
            body={byPhone ? t("auth.sentTo", { last4: target!.slice(-4) }) : t("auth.sentToEmail", { email: target! })}
          />
          <CodeBoxes value={code} onChange={setCode} label="OTP" error={!!codeError} editable={!busy} />
          {codeError ? (
            <Text variant="caption" color="coralInk" role="alert">
              {codeError}
            </Text>
          ) : null}
          {taken ? (
            <TextLink title={t("contact.askUs")} onPress={() => router.push("/help/account?kind=account" as Href)} />
          ) : null}
          <View style={styles.links}>
            <ResendLink wait={wait} busy={busy} onPress={() => void sendCode()} />
            <TextLink
              title={t(byPhone ? "auth.changeNumber" : "auth.changeEmail")}
              disabled={busy}
              onPress={() => {
                setStep("ask");
                setCodeError(null);
                setTaken(false);
              }}
            />
          </View>
          <PasswordField
            label={t("auth.password")}
            value={password}
            onChangeText={setPassword}
            autoComplete="current-password"
            textContentType="password"
            editable={!busy}
            error={passwordError}
          />
          <Text variant="caption" color="inkMuted">
            {t("contact.note")}
          </Text>
        </Screen>
        <BottomBar>
          <Button
            title={t("contact.save")}
            block
            loading={busy}
            disabled={code.length !== CODE_LENGTH}
            onPress={() => void save()}
          />
        </BottomBar>
      </View>
    );
  }

  return (
    <View style={styles.page}>
      <Screen scroll edges={[]}>
        <PageIntro
          Icon={byPhone ? Smartphone : Mail}
          title={t(byPhone ? "contact.phoneTitle" : "contact.emailTitle")}
          body={t(byPhone ? "contact.phoneIntro" : "contact.emailIntro")}
        />
        <TextField
          label={t(byPhone ? "contact.newPhone" : "contact.newEmail")}
          value={value}
          onChangeText={setValue}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete={byPhone ? "tel" : "email"}
          keyboardType={byPhone ? "phone-pad" : "email-address"}
          editable={!busy}
          error={error}
          onSubmitEditing={() => void sendCode()}
        />
      </Screen>
      <BottomBar>
        <Button title={t("auth.sendCode")} block loading={busy} onPress={() => void sendCode()} />
      </BottomBar>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  links: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: spacing.md },
});
