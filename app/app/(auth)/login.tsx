import React, { useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { friendlyMessage } from "../../src/api/client";
import { useSession } from "../../src/auth/SessionContext";
import { toLoginIdentifier } from "../../src/lib/identifier";
import { colors, radii, spacing } from "../../src/theme/tokens";
import { Button, Logo, OfflineBanner, PasswordField, Text, TextField, TextLink } from "../../src/ui";
import { ShieldCheck, Smartphone } from "../../src/ui/icons";

const NOTCHES = 14; // ticket perforation along the bottom of the brand header

/** Sign in with mobile number or email + password. OTP sign-in is one tap away. */
export default function LoginScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { status, signInWithPassword } = useSession();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [idError, setIdError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (status === "signedIn") return <Redirect href="/(tabs)/feed" />;

  async function signIn() {
    const id = toLoginIdentifier(identifier);
    setIdError(id ? null : "Enter a 10-digit mobile number or an email address.");
    setError(null);
    if (!id || !password) {
      if (id) setError("Enter your password.");
      return;
    }
    setBusy(true);
    try {
      await signInWithPassword(id, password);
      router.replace("/(tabs)/feed");
    } catch (err) {
      setError(friendlyMessage(err));
      setPassword("");
    } finally {
      setBusy(false);
    }
  }

  const typed = toLoginIdentifier(identifier) ?? "";

  return (
    <KeyboardAvoidingView
      style={styles.fill}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <StatusBar style="light" />
      <ScrollView
        style={styles.fill}
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + spacing.xl }]}
        keyboardShouldPersistTaps="handled"
      >
        {/* Brand header: navy like the app icon and splash, so opening the app feels continuous. */}
        <View style={[styles.hero, { paddingTop: insets.top + spacing.xl }]}>
          <Logo size={52} onDark />
          <Text variant="display" color="onDark" style={styles.heroTitle} role="heading">
            Welcome back
          </Text>
          <Text variant="body" color="cream" style={styles.heroSub}>
            Find work or hire help near you, with one account.
          </Text>
          <View style={styles.notches} importantForAccessibility="no-hide-descendants">
            {Array.from({ length: NOTCHES }, (_, i) => (
              <View key={i} style={styles.notch} />
            ))}
          </View>
        </View>

        <View style={styles.card}>
          <OfflineBanner />
          <TextField
            label="Mobile number or email"
            value={identifier}
            onChangeText={setIdentifier}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username"
            textContentType="username"
            keyboardType="email-address"
            returnKeyType="next"
            placeholder="98765 43210 or you@example.com"
            editable={!busy}
            error={idError}
          />
          <PasswordField
            label="Password"
            value={password}
            onChangeText={setPassword}
            autoComplete="current-password"
            textContentType="password"
            returnKeyType="go"
            placeholder="Your password"
            editable={!busy}
            error={error}
            onSubmitEditing={() => void signIn()}
          />
          <View style={styles.forgot}>
            <TextLink
              title="Forgot password?"
              disabled={busy}
              onPress={() =>
                router.push({ pathname: "/(auth)/forgot-password", params: { identifier: typed } })
              }
            />
          </View>
          <Button title="Sign in" block loading={busy} onPress={() => void signIn()} />

          <View style={styles.or} importantForAccessibility="no-hide-descendants">
            <View style={styles.rule} />
            <Text variant="caption" color="inkMuted">
              or
            </Text>
            <View style={styles.rule} />
          </View>

          <Button
            title="Sign in with OTP"
            variant="secondary"
            block
            disabled={busy}
            icon={<Smartphone size={18} color={colors.ink} />}
            onPress={() => router.push("/(auth)/otp-login")}
          />
        </View>

        <View style={styles.footer}>
          <View style={styles.signup}>
            <Text variant="body" color="inkMuted">
              New to Gigssy?
            </Text>
            <TextLink
              title="Create an account"
              disabled={busy}
              onPress={() => router.push("/(auth)/signup")}
            />
          </View>
          <View style={styles.trust}>
            <ShieldCheck size={16} color={colors.tealInk} />
            <Text variant="caption" color="inkMuted" style={styles.trustText}>
              Your number stays private. Others see it only after a gig is accepted and unlocked.
            </Text>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const NOTCH = 14;

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.paper },
  scroll: { flexGrow: 1 },
  hero: {
    backgroundColor: colors.ink,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl + spacing.lg, // room for the card to overlap
    gap: spacing.sm,
  },
  heroTitle: { marginTop: spacing.lg },
  heroSub: { opacity: 0.85 },
  notches: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: -NOTCH / 2,
    flexDirection: "row",
    justifyContent: "space-around",
  },
  notch: { width: NOTCH, height: NOTCH, borderRadius: NOTCH / 2, backgroundColor: colors.paper },
  card: {
    marginTop: -spacing.xxl,
    marginHorizontal: spacing.md,
    padding: spacing.lg,
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: colors.ink,
    shadowOpacity: 0.1,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 4,
  },
  forgot: { alignItems: "flex-end", marginTop: -spacing.xs },
  or: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  rule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.borderStrong },
  footer: { paddingHorizontal: spacing.lg, paddingTop: spacing.xl, gap: spacing.lg },
  signup: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    flexWrap: "wrap",
    gap: spacing.xs,
  },
  trust: { flexDirection: "row", gap: spacing.sm, alignItems: "flex-start" },
  trustText: { flex: 1 },
});
