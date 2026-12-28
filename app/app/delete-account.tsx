import React, { useState } from "react";
import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { useMe } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { DeletionPending, useDeletion } from "../src/components/DeletionPending";
import { MenuCard, MenuRow } from "../src/components/MenuRow";
import { PageNotice } from "../src/components/PageNotice";
import { useT } from "../src/i18n";
import { DELETE_WORD, deleteConfirmed, UNDO_DAYS } from "../src/lib/privacy";
import { colors } from "../src/theme/tokens";
import { BottomBar, Button, ErrorState, LoadingState, Screen, Text, TextField } from "../src/ui";
import { Clock, Download, Trash2, Wallet } from "../src/ui/icons";

/** Privacy → Delete my account: what goes, what stays, and DELETE typed to confirm (7-day undo). */
export default function DeleteAccountScreen() {
  const { t } = useT();
  const router = useRouter();
  const me = useMe();
  const deletion = useDeletion();
  const [typed, setTyped] = useState("");
  const { message, request, undo } = deletion;

  if (me.isPending) return <LoadingState label={t("common.loading")} />;
  if (failedToLoad(me)) {
    return <ErrorState message={friendlyMessage(me.error)} onRetry={() => void me.refetch()} />;
  }
  if (me.data.status === "deletion_pending" || deletion.eraseAfter) {
    return (
      <Screen scroll>
        <DeletionPending deletion={deletion} />
      </Screen>
    );
  }

  const toPrivacy = () => (router.canGoBack() ? router.back() : router.replace("/privacy"));

  return (
    <View style={styles.page}>
      <Screen scroll edges={[]}>
        <PageNotice Icon={Trash2} title={t("delete.title")} body={t("privacy.deleteBody", { days: UNDO_DAYS })} />
        <MenuCard>
          <MenuRow Icon={Download} tint="teal" title={t("delete.downloadFirst")} onPress={() => router.push("/privacy")} />
          <MenuRow Icon={Wallet} tint="amber" title={t("delete.lost")} />
          <MenuRow Icon={Clock} tint="grey" title={t("delete.undoAny", { days: UNDO_DAYS })} />
        </MenuCard>
        <TextField
          label={t("privacy.typeToConfirm", { word: DELETE_WORD })}
          value={typed}
          onChangeText={setTyped}
          placeholder={DELETE_WORD}
          autoCapitalize="characters"
          autoCorrect={false}
        />
      </Screen>
      <BottomBar>
        {message ? (
          <Text variant="caption" color={undo.isSuccess && !request.isError ? "tealInk" : "coralInk"} role="alert">
            {message}
          </Text>
        ) : null}
        <Button
          title={t("privacy.delete")}
          variant="destructive"
          block
          disabled={!deleteConfirmed(typed)}
          loading={request.isPending}
          onPress={() => request.mutate(undefined, { onSuccess: () => setTyped("") })}
        />
        <Button title={t("delete.keep")} variant="secondary" block disabled={request.isPending} onPress={toPrivacy} />
      </BottomBar>
    </View>
  );
}

const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: colors.paper } });
