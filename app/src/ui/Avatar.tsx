import React, { useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import { apiUrl } from "../config/env";
import { avatarColors, fonts } from "../theme/tokens";
import { Text } from "./Text";

/** "Asha Rao" -> "AR", "asha" -> "A". Placeholder and empty names get no letters. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  const first = words[0][0] ?? "";
  const last = words.length > 1 ? (words[words.length - 1][0] ?? "") : "";
  return (first + last).toUpperCase();
}

/** Picked from the name, so a person keeps their colour on every page and after a restart. */
export function avatarTone(name: string): (typeof avatarColors)[number] {
  let sum = 0;
  for (const letter of name.trim().toLowerCase()) sum = (sum * 31 + (letter.codePointAt(0) ?? 0)) % 9973;
  return avatarColors[sum % avatarColors.length];
}

interface AvatarProps {
  name: string;
  /** `avatar_url` from the API (a signed link; relative in local development). */
  url?: string | null;
  size?: number;
}

/**
 * The profile photo, or the person's initials when there is none or it fails to load
 * (an expired signed link, no network). Never a stock picture: no dummy data.
 */
export function Avatar({ name, url, size = 56 }: AvatarProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const circle = { width: size, height: size, borderRadius: size / 2 };
  const tone = avatarTone(name);
  const showPhoto = !!url && failedUrl !== url;
  return (
    <View
      style={[styles.circle, circle, { backgroundColor: tone.bg }]}
      accessibilityRole="image"
      accessibilityLabel={showPhoto ? `${name}'s profile photo` : `${name}, no profile photo`}
    >
      {showPhoto ? (
        <Image testID="avatar-photo" source={{ uri: apiUrl(url) }} style={circle} onError={() => setFailedUrl(url)} />
      ) : (
        <Text
          allowFontScaling={false} // the circle has a fixed size
          style={[styles.letters, { color: tone.fg, fontSize: size * 0.38, lineHeight: size * 0.46 }]}
        >
          {initials(name)}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  letters: { fontFamily: fonts.display },
});
