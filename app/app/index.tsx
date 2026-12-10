import { Redirect } from "expo-router";
import { useSession } from "../src/auth/SessionContext";
import { LoadingState } from "../src/ui";
import { useT } from "../src/i18n";

/** Entry point: decide by session status. Signed in -> nearby gigs; otherwise -> sign in. */
export default function Index() {
  const { status } = useSession();
  const { t } = useT();
  if (status === "loading") return <LoadingState label={t("start.loading")} />;
  return <Redirect href={status === "signedIn" ? "/(tabs)/feed" : "/(auth)/login"} />;
}
