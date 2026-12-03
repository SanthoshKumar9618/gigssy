import { Redirect } from "expo-router";
import { useSession } from "../src/auth/SessionContext";
import { LoadingState } from "../src/ui";

/** Entry point: decide by session status. Signed in -> nearby gigs; otherwise -> sign in. */
export default function Index() {
  const { status } = useSession();
  if (status === "loading") return <LoadingState label="Starting Gigssy…" />;
  return <Redirect href={status === "signedIn" ? "/(tabs)/feed" : "/(auth)/login"} />;
}
