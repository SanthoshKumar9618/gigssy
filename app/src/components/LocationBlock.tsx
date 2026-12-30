import React from "react";
import { Platform, StyleSheet, View } from "react-native";
import { openLink } from "../lib/links";
import { Lock, MapPin } from "../ui/icons";
import { useT } from "../i18n";
import { directionsUrl, mapsUrl } from "../lib/maps";
import { colors, spacing } from "../theme/tokens";
import { Button, Card, Text } from "../ui";

interface LocationBlockProps {
  /** The contact is unlocked (or it is their own gig): opens the entrance photo, not the address. */
  unlocked: boolean;
  areaLabel: string;
  /** Sent by the server to whoever may see it, since M6a also before an unlock. */
  exactAddress?: string;
  /** Why there is no address; older servers don't say. */
  hiddenBecause?: string | null;
  onVerifyId?: () => void;
  /** For the person who has to get there: the way (M6b), and Navigate instead of Open in Maps. */
  route?: React.ReactNode;
  lat?: number;
  lng?: number;
  /** The job has a 360° entrance photo; the button opens the in-app viewer. */
  hasPano?: boolean;
  onOpenPano?: () => void;
}

export function LocationBlock({
  unlocked,
  areaLabel,
  exactAddress,
  hiddenBecause,
  onVerifyId,
  route,
  lat,
  lng,
  hasPano,
  onOpenPano,
}: LocationBlockProps) {
  const { t } = useT();
  function openMaps() {
    if (lat == null || lng == null) return;
    openLink(route ? directionsUrl(lat, lng, Platform.OS) : mapsUrl(lat, lng, Platform.OS));
  }

  function hiddenText() {
    if (hiddenBecause === "verify_id") return t("loc.verifyId");
    if (hiddenBecause === "closed") return t("loc.closed");
    if (hiddenBecause === "suspended") return t("loc.suspended");
    if (hiddenBecause === "daily_limit") return t("loc.dailyLimit");
    return hasPano ? t("loc.lockedPano") : t("loc.locked");
  }

  return (
    <Card>
      <Text variant="label" color="inkMuted">
        {t("loc.title")}
      </Text>
      <View style={styles.area}>
        <MapPin color={colors.inkMuted} size={18} />
        <Text variant="bodyStrong">{areaLabel}</Text>
      </View>
      {exactAddress ? (
        <>
          <Text variant="body">{exactAddress}</Text>
          {route}
          <View style={styles.actions}>
            <Button title={t(route ? "route.navigate" : "loc.openMaps")} variant="secondary" grow onPress={openMaps} />
            {unlocked && hasPano && onOpenPano ? (
              <Button title={t("loc.pano")} variant="secondary" grow onPress={onOpenPano} />
            ) : null}
          </View>
          {hasPano && !unlocked ? <Locked text={t("loc.panoLocked")} /> : null}
        </>
      ) : (
        <>
          <Locked text={hiddenText()} />
          {hiddenBecause === "verify_id" && onVerifyId ? (
            <Button title={t("loc.verifyButton")} variant="secondary" onPress={onVerifyId} />
          ) : null}
        </>
      )}
    </Card>
  );
}

function Locked({ text }: { text: string }) {
  return (
    <View style={styles.area}>
      <Lock color={colors.inkFaint} size={16} />
      <Text variant="caption" color="inkMuted" style={styles.flex}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  area: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.xs },
  flex: { flex: 1 },
});
