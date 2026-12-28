import { Redirect, type Href } from "expo-router";
import { useSession } from "../src/auth/SessionContext";
import { LoadingState } from "../src/ui";
import { useT } from "../src/i18n";

/** Entry point: signed in -> nearby gigs; the very first start -> choose a language; else sign in. */
export default function Index() {
  const { status } = useSession();
  const { t, mustChoose } = useT();
  if (status === "loading" || (status !== "signedIn" && mustChoose === null)) return <LoadingState label={t("start.loading")} />;
  if (status !== "signedIn" && mustChoose) return <Redirect href={"/language" as Href} />;
  return <Redirect href={status === "signedIn" ? "/(tabs)/feed" : "/(auth)/login"} />;
}
