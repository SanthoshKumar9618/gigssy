import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Address, AppRole } from "../lib/profile";
import { uploadPhoto } from "../media/upload";
import { api } from "./instance";
import { queryKeys } from "./queries";

export interface ProfileChanges {
  displayName?: string;
  cityCode?: string;
  /** "" clears the bio. */
  bio?: string;
  /** Every part empty clears it. */
  address?: Address;
  /** Only sent when given; [] means "alert me about every category". */
  skills?: string[];
  roles?: AppRole[];
}

/**
 * Saves the onboarding / edit-profile form: PATCH /v1/me first (name, city, bio), then
 * skills and roles. Each call returns the whole account, so the last answer becomes the
 * cached `me` and every screen shows the new values without a refetch.
 */
export function useSaveProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (changes: ProfileChanges) => {
      let me = await api.patch("/v1/me", {
        body: {
          display_name: changes.displayName ?? null,
          home_city_code: changes.cityCode ?? null,
          bio: changes.bio ?? null,
          address: changes.address ?? null,
        },
      });
      if (changes.skills) {
        me = await api.put("/v1/me/skills", {
          body: { category_codes: changes.skills },
        });
      }
      if (changes.roles) {
        me = await api.put("/v1/me/roles", { body: { roles: changes.roles } });
      }
      return me;
    },
    onSuccess: (me) => queryClient.setQueryData(queryKeys.me, me),
  });
}

/** Profile photos are shown small: 512 px is sharp on any phone and uploads quickly. */
export const AVATAR_WIDTH = 512;

/**
 * Upload a picked photo as the profile photo: upload (purpose `avatar`, which also strips
 * EXIF/GPS on the server) -> PUT /v1/me/avatar. Saved at once, not with the form's "Save".
 * The server deletes the previous photo.
 */
export function useSetAvatar() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (uri: string) => {
      const media_id = await uploadPhoto(uri, "avatar", AVATAR_WIDTH);
      return api.put("/v1/me/avatar", { body: { media_id } });
    },
    onSuccess: (me) => queryClient.setQueryData(queryKeys.me, me),
  });
}

/** DELETE /v1/me/avatar: back to initials; the server deletes the file. */
export function useRemoveAvatar() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete("/v1/me/avatar", {}),
    onSuccess: (me) => queryClient.setQueryData(queryKeys.me, me),
  });
}
