/// <reference types="node" />
/**
 * F4.8 store readiness: the things App Store / Play review rejects, checked on every test run.
 * Icons and splash, permission texts, no permission we don't use, one id per build.
 */
import fs from "fs";
import path from "path";

const ROOT = path.join(__dirname, "..");
const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, "app.json"), "utf8")).expo;
const eas = JSON.parse(fs.readFileSync(path.join(ROOT, "eas.json"), "utf8"));

/** PNG header: width, height and colour type (2 = RGB, 6 = RGBA). */
function png(rel: string): { width: number; height: number; alpha: boolean } {
  const b = fs.readFileSync(path.join(ROOT, rel));
  expect(b.subarray(1, 4).toString()).toBe("PNG");
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), alpha: b[25] === 6 || b[25] === 4 };
}

function plugin(name: string): Record<string, unknown> {
  const entry = appJson.plugins.find((p: unknown) => (Array.isArray(p) ? p[0] : p) === name);
  expect(entry).toBeDefined();
  return Array.isArray(entry) ? entry[1] : {};
}

interface BuiltConfig {
  name: string;
  android: { package: string };
  ios: { bundleIdentifier: string };
}

function configFor(env: string): BuiltConfig {
  const before = process.env.APP_ENV;
  process.env.APP_ENV = env;
  try {
    let cfg = {} as BuiltConfig;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const make = require("../app.config").default;
      cfg = make({ config: appJson, projectRoot: ROOT });
    });
    return cfg;
  } finally {
    process.env.APP_ENV = before;
  }
}

describe("icons and splash", () => {
  it("app icon is 1024x1024 with no transparency (App Store rejects alpha)", () => {
    expect(png(appJson.icon)).toEqual({ width: 1024, height: 1024, alpha: false });
    expect(png(appJson.ios.icon)).toEqual({ width: 1024, height: 1024, alpha: false });
  });
  it("Android adaptive icon is 1024x1024 on the logo blue, with a one-colour version", () => {
    const fg = png(appJson.android.adaptiveIcon.foregroundImage);
    expect([fg.width, fg.height]).toEqual([1024, 1024]);
    expect(appJson.android.adaptiveIcon.backgroundColor).toBe("#003B99");
    expect(plugin("expo-splash-screen").backgroundColor).toBe("#003B99");
    // Android tints these two, so they must be see-through around the ticket.
    expect(png(appJson.android.adaptiveIcon.monochromeImage)).toEqual({ width: 1024, height: 1024, alpha: true });
    expect(png(String(plugin("expo-notifications").icon))).toEqual({ width: 96, height: 96, alpha: true });
  });
  it("splash image is square and big enough for the 200 pt logo", () => {
    const opts = plugin("expo-splash-screen");
    const s = png(String(opts.image));
    expect(s.width).toBe(s.height);
    expect(s.width).toBeGreaterThanOrEqual(3 * Number(opts.imageWidth)); // sharp at @3x
  });
});

describe("permissions", () => {
  it("asks only for what the app uses, with a reason that names every use", () => {
    const location = plugin("expo-location");
    expect(location.locationWhenInUsePermission).toMatch(/gigs near you/);
    expect(location.locationAlwaysPermission).toBe(false); // no background location
    expect(location.locationAlwaysAndWhenInUsePermission).toBe(false);
    expect(location.isAndroidBackgroundLocationEnabled).toBe(false);
    expect(location.motionUsagePermission).toBe(false);

    const picker = plugin("expo-image-picker");
    for (const use of [/ID/, /profile photo/, /360/]) expect(picker.cameraPermission).toMatch(use);
    expect(`${picker.cameraPermission} ${picker.photosPermission}`).not.toMatch(/police/);
    expect(picker.microphonePermission).toBe(false); // photos only, never video

    expect(plugin("expo-secure-store").faceIDPermission).toBe(false);
    expect(appJson.android.blockedPermissions).toContain("android.permission.RECORD_AUDIO");
  });
  it("blocks Android permissions the app never uses (Play review asks about each one)", () => {
    // Photos come from the system picker (no storage permission); nothing draws over other apps.
    for (const p of ["READ_EXTERNAL_STORAGE", "WRITE_EXTERNAL_STORAGE", "SYSTEM_ALERT_WINDOW", "RECORD_AUDIO"]) {
      expect(appJson.android.blockedPermissions).toContain(`android.permission.${p}`);
    }
  });
  it("has no generic placeholder text that review would reject", () => {
    const text = JSON.stringify(appJson);
    expect(text).not.toMatch(/Allow \$\(PRODUCT_NAME\)/);
  });
});

describe("iOS privacy", () => {
  it("declares no tracking and the reasons for the system APIs React Native uses", () => {
    const m = appJson.ios.privacyManifests;
    expect(m.NSPrivacyTracking).toBe(false);
    const types = m.NSPrivacyAccessedAPITypes.map((t: { NSPrivacyAccessedAPIType: string }) => t.NSPrivacyAccessedAPIType);
    expect(types).toEqual(
      expect.arrayContaining(["NSPrivacyAccessedAPICategoryUserDefaults", "NSPrivacyAccessedAPICategoryFileTimestamp"])
    );
    expect(appJson.ios.infoPlist.ITSAppUsesNonExemptEncryption).toBe(false); // only HTTPS
    expect(appJson.ios.supportsTablet).toBe(false); // so no iPad screenshots are needed
  });
});

describe("three builds", () => {
  it("each build has its own name and id, and only production is called Gigssy", () => {
    const dev = configFor("development");
    const prev = configFor("preview");
    const prod = configFor("production");
    expect([dev.android.package, prev.android.package, prod.android.package]).toEqual([
      "com.gigssy.app.dev",
      "com.gigssy.app.staging",
      "com.gigssy.app",
    ]);
    expect(prod.ios.bundleIdentifier).toBe("com.gigssy.app");
    expect([dev.name, prev.name, prod.name]).toEqual(["Gigssy Dev", "Gigssy Staging", "Gigssy"]);
  });
  it("store builds talk to the real API over HTTPS only", () => {
    for (const profile of ["preview", "production"]) {
      const env = eas.build[profile].env;
      expect(env.EXPO_PUBLIC_API_URL).toMatch(/^https:\/\//);
      expect(env.EXPO_PUBLIC_WS_URL).toMatch(/^wss:\/\//);
    }
    expect(eas.build.production.autoIncrement).toBe(true); // every upload needs a new build number
  });
});
