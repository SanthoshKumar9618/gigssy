import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { api } from "../api/instance";
import type { Schemas } from "../api/types";

export type MediaPurpose = Schemas["MediaPurpose"];

export class UploadFailed extends Error {
  constructor(public readonly status: number) {
    super("UPLOAD_FAILED");
  }
}

/** Camera (selfie, ID) or gallery; null if the person cancelled or refused permission. */
export async function pickPhoto(source: "camera" | "library", front = false): Promise<string | null> {
  const perm =
    source === "camera"
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return null;
  const opts: ImagePicker.ImagePickerOptions = {
    mediaTypes: ["images"],
    quality: 1,
    cameraType: front ? ImagePicker.CameraType.front : ImagePicker.CameraType.back,
  };
  const res =
    source === "camera" ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  return res.canceled ? null : (res.assets[0]?.uri ?? null);
}

/**
 * Shrink (max 1600 px, JPEG) -> ask the API for a short-lived signed upload link -> PUT the
 * bytes straight to cloud storage (never through our API) -> tell the API it's done, which
 * checks the file and strips EXIF/GPS. Returns the media id for the KYC/job request.
 */
export async function uploadPhoto(uri: string, purpose: MediaPurpose): Promise<string> {
  const small = await ImageManipulator.manipulateAsync(uri, [{ resize: { width: 1600 } }], {
    compress: 0.8,
    format: ImageManipulator.SaveFormat.JPEG,
  });
  const blob = await (await fetch(small.uri)).blob();
  const { media_id, upload_url } = await api.post("/v1/media/upload-url", {
    body: { purpose, content_type: "image/jpeg", size_bytes: blob.size },
  });
  const put = await fetch(upload_url, {
    method: "PUT",
    headers: { "Content-Type": "image/jpeg" },
    body: blob,
  });
  if (!put.ok) throw new UploadFailed(put.status);
  await api.post("/v1/media/{media_id}/complete", { path: { media_id } });
  return media_id;
}
