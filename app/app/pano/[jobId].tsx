import React, { useState } from "react";
import { useLocalSearchParams } from "expo-router";
import { Image, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { friendlyMessage, isApiError } from "../../src/api/client";
import { usePano } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { apiUrl } from "../../src/config/env";
import { spacing } from "../../src/theme/tokens";
import { ErrorState, LoadingState, Screen, Text } from "../../src/ui";
import { useT } from "../../src/i18n";

/**
 * The 360° entrance photo. A phone panorama is a wide strip (up to 2:1 or wider); the viewer
 * shows it at screen height and lets you drag sideways to look around. No WebGL sphere: it
 * needs no extra native module and works in Expo Go and the store build alike.
 */
export default function PanoViewerScreen() {
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  const { t } = useT();
  const pano = usePano(jobId, true);
  const { height: screenHeight } = useWindowDimensions();
  const [ratio, setRatio] = useState(2);
  const [failed, setFailed] = useState(false);

  if (pano.isPending) return <LoadingState label={t("pano.opening")} />;
  if (failedToLoad(pano)) {
    const locked = isApiError(pano.error, "PANO_LOCKED");
    return (
      <ErrorState
        message={locked ? t("pano.locked") : friendlyMessage(pano.error)}
        onRetry={locked ? undefined : () => void pano.refetch()}
        retrying={pano.isFetching}
      />
    );
  }
  if (failed) {
    return (
      <ErrorState
        message={t("pano.loadFailed")}
        onRetry={() => {
          // The new link first: showing the picture again with the expired one just fails again.
          void pano.refetch().then(() => setFailed(false));
        }}
        retrying={pano.isFetching}
      />
    );
  }

  const height = Math.round(screenHeight * 0.6);
  return (
    <Screen edges={[]}>
      <Text variant="caption" color="inkMuted" style={styles.hint}>
        {t("pano.drag")}
      </Text>
      <View style={{ height }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <Image
            accessible
            accessibilityLabel={t("pano.a11y")}
            source={{ uri: apiUrl(pano.data.url) }}
            style={{ height, width: Math.round(height * ratio) }}
            resizeMode="cover"
            onLoad={(e) => {
              const { width, height: h } = e.nativeEvent.source;
              if (width && h) setRatio(width / h);
            }}
            onError={() => setFailed(true)}
          />
        </ScrollView>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hint: { paddingVertical: spacing.sm },
});
