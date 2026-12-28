import React from "react";
import { friendlyMessage } from "../api/client";
import { useOnline } from "../api/online";
import { useT } from "../i18n";
import { Text } from "../ui";

/**
 * Above data that is still shown although its refresh failed (see failedToLoad). Without a
 * connection the offline banner already says so; this covers timeouts and server errors.
 */
export function RefreshNote({ query }: { query: { isError: boolean; error: unknown } }) {
  const online = useOnline();
  const { t } = useT();
  if (!query.isError || !online) return null;
  return (
    <Text variant="caption" color="coralInk" role="alert">
      {t("common.refreshFailed")} {friendlyMessage(query.error)}
    </Text>
  );
}
