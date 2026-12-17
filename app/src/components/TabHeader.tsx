import React, { useCallback } from "react";
import { BackHandler } from "react-native";
import { useFocusEffect } from "expo-router";
import { AppHeader } from "./AppHeader";

/**
 * Header of the Chat and Profile tabs. The back arrow and the phone's own back button do the
 * same thing: return to the side you are on (Find work or Need help) instead of closing the app.
 */
export function TabHeader({ title, onHome }: { title: string; onHome: () => void }) {
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        onHome();
        return true;
      });
      return () => sub.remove();
    }, [onHome]),
  );
  return <AppHeader title={title} onBack={onHome} />;
}
