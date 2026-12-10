import React from "react";
import { friendlyMessage } from "../api/client";
import { useOnline } from "../api/online";
import { Text } from "../ui";

/**
 * Above data that is still shown although its refresh failed (see failedToLoad). Without a
 * connection the offline banner already says so; this covers timeouts and server errors.
 */
export function RefreshNote({ query }: { query: { isError: boolean; error: unknown } }) {
  const online = useOnline();
  if (!query.isError || !online) return null;
  return (
    <Text variant="caption" color="coralInk" role="alert">
      Couldn't refresh, so this may be out of date. {friendlyMessage(query.error)}
    </Text>
  );
}
