import { Redirect } from "expo-router";

/**
 * The client's "Post a gig" tab. Pressing the tab opens /jobs/new on the stack (see
 * (tabs)/_layout.tsx), so this screen only renders if the tab is reached another way,
 * e.g. a deep link; it forwards to the same form.
 */
export default function PostGigTab() {
  return <Redirect href="/jobs/new" />;
}
