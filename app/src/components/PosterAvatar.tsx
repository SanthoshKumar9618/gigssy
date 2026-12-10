import React from "react";
import { usePublicProfile } from "../api/queries";
import { Avatar } from "../ui";

/**
 * The poster's photo from their public card (`GET /v1/users/{id}/public`, one request per
 * poster, cached). Initials while it loads, when there is no photo or when the lookup fails:
 * a missing face must never hide the gig itself.
 */
export function PosterAvatar({ userId, name, size = 32 }: { userId: string | null; name: string; size?: number }) {
  const profile = usePublicProfile(userId);
  return <Avatar name={name} url={profile.data?.avatar_url ?? null} size={size} />;
}
