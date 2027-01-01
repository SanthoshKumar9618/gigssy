import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";

/**
 * Keyboard avoidance: the box being typed in stays above the keyboard (1 Jan 2027).
 *
 * iPhone does this with built-in props. On Android the app draws edge to edge, so the system no
 * longer shrinks the page when the keyboard opens, and React Native's props for it are
 * iPhone-only. Here we measure how much of the page the keyboard covers and give that space up.
 */

interface Span {
  top: number;
  height: number;
}

/** How much of a page the keyboard covers. 0 when the page ends above it. */
export function coveredBy(page: Span, keyboardTop: number): number {
  return Math.max(0, page.top + page.height - keyboardTop);
}

const ROOM_BELOW = 56; // the hint or error line under a box
const ROOM_ABOVE = 36; // its label

/** How far to scroll so the box, its label and its hint can be seen. 0 when they already can. */
export function scrollNeeded(field: Span, view: Span): number {
  const down = field.top + field.height + ROOM_BELOW - (view.top + view.height);
  const most = field.top - ROOM_ABOVE - view.top; // never push the top of a tall box out of sight
  return Math.max(0, Math.min(down, most));
}

/** Gives up the space the keyboard covers, for pages with a fixed box at the bottom (chat). */
export function KeyboardSpace({
  children,
  style,
  inset = 0,
  onResize,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Space the page already keeps free at the bottom for the system's buttons. */
  inset?: number;
  /** After the free space changed while the keyboard is open. */
  onResize?: () => void;
}) {
  const page = useRef<React.ComponentRef<typeof View>>(null);
  const keyboardTop = useRef<number | null>(null);
  const [covered, setCovered] = useState(0);

  const measure = useCallback(() => {
    page.current?.measureInWindow((_x, top, _w, height) => {
      if (keyboardTop.current !== null) setCovered(coveredBy({ top, height }, keyboardTop.current));
    });
  }, []);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const shown = Keyboard.addListener("keyboardDidShow", (e) => {
      keyboardTop.current = e.endCoordinates.screenY;
      measure();
    });
    const hidden = Keyboard.addListener("keyboardDidHide", () => {
      keyboardTop.current = null;
      setCovered(0);
    });
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, [measure]);

  if (Platform.OS !== "android") {
    return (
      <KeyboardAvoidingView style={[styles.fill, style]} behavior="padding">
        {children}
      </KeyboardAvoidingView>
    );
  }
  // The outer box keeps its size, so measuring it again never counts our own padding. On an older
  // Android that does shrink the page, it is measured again and nothing is added twice.
  return (
    <View ref={page} collapsable={false} style={[styles.fill, style]} onLayout={measure}>
      <View style={[styles.fill, { paddingBottom: Math.max(0, covered - inset) }]}>
        <View style={styles.fill} onLayout={() => (keyboardTop.current !== null ? onResize?.() : undefined)}>
          {children}
        </View>
      </View>
    </View>
  );
}

/** A scrolling form. The box being typed in moves up above the keyboard, also when the person
 * goes to the next box with the keyboard already open. */
export function KeyboardScroll({ children, onScroll, ...rest }: ScrollViewProps) {
  const list = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const frame = useRef<React.ComponentRef<typeof View>>(null);
  const offset = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reveal = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    // After Android's own small scroll to the box, so the two don't add up.
    timer.current = setTimeout(() => {
      const field = TextInput.State.currentlyFocusedInput();
      if (!field || !Keyboard.isVisible()) return;
      frame.current?.measureInWindow((_x, top, _w, height) => {
        field.measureInWindow((_fx, fieldTop, _fw, fieldHeight) => {
          const by = scrollNeeded({ top: fieldTop, height: fieldHeight }, { top, height });
          if (by > 0) list.current?.scrollTo({ y: offset.current + by, animated: true });
        });
      });
    }, 80);
  }, []);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  if (Platform.OS !== "android") {
    return (
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets onScroll={onScroll} {...rest}>
        {children}
      </ScrollView>
    );
  }
  return (
    <KeyboardSpace onResize={reveal}>
      <View ref={frame} collapsable={false} style={styles.fill} onFocus={reveal}>
        <ScrollView
          ref={list}
          keyboardShouldPersistTaps="handled"
          scrollEventThrottle={16}
          onScroll={(e) => {
            offset.current = e.nativeEvent.contentOffset.y;
            onScroll?.(e);
          }}
          {...rest}
        >
          {children}
        </ScrollView>
      </View>
    </KeyboardSpace>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
