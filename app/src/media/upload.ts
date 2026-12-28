import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { Alert } from "react-native";
import { api } from "../api/instance";
import type { Schemas } from "../api/types";
import { apiUrl } from "../config/env";
import { translate } from "../i18n";
import { openAppSettings } from "../lib/links";

export type MediaPurpose = Schemas["MediaPurpose"];

export class UploadFailed extends Error {
  constructor(public readonly status: number) {
    super("UPLOAD_FAILED");
  }
}

/**
 * Camera (selfie, ID) or gallery; null if the person cancelled or it couldn't open (they are
 * told why, so a tap never does nothing). Only the camera needs permission: the gallery is the
 * phone's own picker. Asking for storage there broke it on Android 12 and older, because the
 * build blocks those permissions (app.json), so the answer was always no.
 * `square` lets them crop to a square first (the profile photo).
 */
export async function pickPhoto(source: "camera" | "library", front = false, square = false): Promise<string | null> {
  const opts: ImagePicker.ImagePickerOptions = {
    mediaTypes: ["images"],
    quality: 1,
    cameraType: front ? ImagePicker.CameraType.front : ImagePicker.CameraType.back,
    ...(square ? { allowsEditing: true, aspect: [1, 1] as [number, number] } : {}),
  };
  try {
    if (source === "camera") {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        // Refused just now: they know, and the next tap asks again. Refused for good: only settings help.
        if (!perm.canAskAgain) {
          Alert.alert(translate("photo.cameraOffTitle"), translate("photo.cameraOffBody"), [
            { text: translate("blocked.cancel"), style: "cancel" },
            { text: translate("feed.openSettings"), onPress: openAppSettings },
          ]);
        }
        return null;
      }
    }
    const res =
      source === "camera" ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    return res.canceled ? null : (res.assets[0]?.uri ?? null);
  } catch {
    Alert.alert(translate("common.somethingWrong"), translate("photo.openFailed"));
    return null;
  }
}

/**
 * The photo's bytes from the resizer's base64. Never `fetch("file://...")`: in Expo Go the
 * cache path holds encoded characters (`%2540anonymous%252F...`), Expo's fetch doesn't decode
 * them, and for a missing file it RESOLVES with a 404 whose body is the text "File not found".
 * That text was uploaded as the photo, and the server refused it (UPLOAD_REJECTED, 17 Dec 2026).
 */
function photoBytes(base64: string | undefined): Uint8Array<ArrayBuffer> {
  const raw = atob(base64 ?? "");
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new UploadFailed(0); // not a JPEG: don't send it
  return bytes;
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
    base64: true,
  });
  const bytes = photoBytes(small.base64);
  const { media_id, upload_url } = await api.post("/v1/media/upload-url", {
    body: { purpose, content_type: "image/jpeg", size_bytes: bytes.length },
  });
  const put = await fetch(apiUrl(upload_url), {
    method: "PUT",
    headers: { "Content-Type": "image/jpeg" },
    body: bytes,
  });
  if (!put.ok) throw new UploadFailed(put.status);
  await api.post("/v1/media/{media_id}/complete", { path: { media_id } });
  return media_id;
}
