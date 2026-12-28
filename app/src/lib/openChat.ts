import type { useRouter } from "expo-router";
import { Alert } from "react-native";
import { friendlyMessage } from "../api/client";
import { api } from "../api/instance";
import { translate } from "../i18n";

/** Opens the chat that the server created when the application was accepted. "late" puts that
 * message in the box, ready to change; the person still sends it. */
export async function openChat(router: ReturnType<typeof useRouter>, applicationId: string, say?: "late") {
  try {
    const res = await api.get("/v1/applications/{application_id}/conversation", {
      path: { application_id: applicationId },
    });
    router.push(`/chat/${res.conversation_id}${say ? `?say=${say}` : ""}`);
  } catch (err) {
    Alert.alert(translate("job.chat"), friendlyMessage(err));
  }
}
