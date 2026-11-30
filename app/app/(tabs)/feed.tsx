import React, { useState } from "react";
import { useRouter } from "expo-router";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { JobTicketCard, type JobTicketItem } from "../../src/components/JobTicketCard";
import { colors, radii, spacing } from "../../src/theme/tokens";

const PREVIEW_JOBS: JobTicketItem[] = [
  {
    id: "0194b1a0-1001-7000-8000-000000000001",
    title: "Event registration desk (Indiranagar)",
    category: "event_staff",
    areaLabel: "Indiranagar • 1.2 km",
    payPaise: 80_000,
    slots: 2,
    filledSlots: 0,
    urgency: "urgent",
    startsAt: "2026-12-06T03:30:00Z",
    clientName: "Rohan S",
    clientVerified: true,
  },
  {
    id: "0194b1a0-1002-7000-8000-000000000002",
    title: "Class 10 Maths revision session",
    category: "tuition",
    areaLabel: "Koramangala • 2.8 km",
    payPaise: 70_000,
    slots: 1,
    filledSlots: 0,
    urgency: "today",
    startsAt: "2026-12-06T10:30:00Z",
    clientName: "Meera K",
    clientVerified: true,
  },
];

export default function FeedScreen() {
  const router = useRouter();
  const [filter, setFilter] = useState<string>("all");

  const items =
    filter === "all" ? PREVIEW_JOBS : PREVIEW_JOBS.filter((j) => j.category === filter);

  return (
    <View style={styles.container}>
      <View style={styles.filterRow}>
        {["all", "event_staff", "tuition", "delivery"].map((cat) => (
          <Pressable
            key={cat}
            style={[styles.chip, filter === cat && styles.chipActive]}
            onPress={() => setFilter(cat)}
          >
            <Text style={[styles.chipText, filter === cat && styles.chipTextActive]}>
              {cat.replace("_", " ")}
            </Text>
          </Pressable>
        ))}
      </View>

      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.xl }}
        renderItem={({ item }) => (
          <JobTicketCard job={item} onPress={() => router.push(`/jobs/${item.id}`)} />
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.md, backgroundColor: colors.paper, gap: spacing.md },
  filterRow: { flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontSize: 12, fontWeight: "600", color: colors.ink },
  chipTextActive: { color: colors.paper },
});
