import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { api } from "../api/instance";
import type { Schemas } from "../api/types";
import { apiUrl } from "../config/env";

export type MediaPurpose = Schemas["MediaPurpose"];

export class UploadFailed extends Error {
  constructor(public readonly status: number) {
    super("UPLOAD_FAILED");
  }
}

/**
 * Camera (selfie, ID) or gallery; null if the person cancelled or refused permission.
 * `square` lets them crop to a square first (the profile photo).
 */
export async function pickPhoto(source: "camera" | "library", front = false, square = false): Promise<string | null> {
  const perm =
    source === "camera"
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return null;
  const opts: ImagePicker.ImagePickerOptions = {
    mediaTypes: ["images"],
    quality: 1,
    cameraType: front ? ImagePicker.CameraType.front : ImagePicker.CameraType.back,
    ...(square ? { allowsEditing: true, aspect: [1, 1] as [number, number] } : {}),
  };
  const res =
    source === "camera" ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  return res.canceled ? null : (res.assets[0]?.uri ?? null);
}

/**
 * Shrink (`maxWidth`, default 1600 px, JPEG) -> ask the API for a short-lived signed upload link -> PUT the
 * bytes straight to cloud storage (never through our API; in local development the link is
 * the API's own dev storage, see `joinApiUrl`) -> tell the API it's done, which
 * checks the file and strips EXIF/GPS. Returns the media id for the KYC/job/avatar request.
 */
export async function uploadPhoto(uri: string, purpose: MediaPurpose, maxWidth = 1600): Promise<string> {
  const small = await ImageManipulator.manipulateAsync(uri, [{ resize: { width: maxWidth } }], {
    compress: 0.8,
    format: ImageManipulator.SaveFormat.JPEG,
  });
  const blob = await (await fetch(small.uri)).blob();
  const { media_id, upload_url } = await api.post("/v1/media/upload-url", {
    body: { purpose, content_type: "image/jpeg", size_bytes: blob.size },
  });
  const put = await fetch(apiUrl(upload_url), {
    method: "PUT",
    headers: { "Content-Type": "image/jpeg" },
    body: blob,
  });
  if (!put.ok) throw new UploadFailed(put.status);
  await api.post("/v1/media/{media_id}/complete", { path: { media_id } });
  return media_id;
}
