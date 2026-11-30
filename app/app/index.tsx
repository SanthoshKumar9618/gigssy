import { Redirect } from "expo-router";

export default function Index() {
  // Entry point routes authenticated users to /(tabs)/feed and unauthenticated to /(auth)/login
  return <Redirect href="/(tabs)/feed" />;
}
