/// <reference types="node" />
/**
 * F5.6 release settings: store submit profiles, staged rollout, OTA channels and the
 * ota-update script that pins the API URLs into an OTA bundle.
 */
import fs from "fs";
import path from "path";

const ROOT = path.join(__dirname, "..");
const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, "app.json"), "utf8")).expo;
const eas = JSON.parse(fs.readFileSync(path.join(ROOT, "eas.json"), "utf8"));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

interface Plan {
  channel: string;
  env: Record<string, string | undefined>;
  args: string[];
  rollout: number;
  dryRun: boolean;
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ota = require("../scripts/ota-update") as {
  otaPlan: (easJson: unknown, argv: string[], env: Record<string, string | undefined>) => Plan;
  quoteForCmd: (arg: string) => string;
};

/** What a developer's PC has from app/.env: the local API. */
const DEV_SHELL = {
  PATH: "/usr/bin",
  EXPO_PUBLIC_API_URL: "http://localhost:8080",
  EXPO_PUBLIC_WS_URL: "ws://localhost:8080/v1/ws",
};

function configFor(env: string, projectId?: string): Record<string, unknown> {
  const before = { APP_ENV: process.env.APP_ENV, EAS_PROJECT_ID: process.env.EAS_PROJECT_ID };
  process.env.APP_ENV = env;
  if (projectId) process.env.EAS_PROJECT_ID = projectId;
  else delete process.env.EAS_PROJECT_ID;
  try {
    let cfg: Record<string, unknown> = {};
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const make = require("../app.config").default;
      cfg = make({ config: appJson, projectRoot: ROOT });
    });
    return cfg;
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe("store submit profiles", () => {
  it("beta goes to testers only: Play internal track, fully released there", () => {
    expect(eas.submit.beta.android).toEqual({ track: "internal", releaseStatus: "completed" });
  });

  it("production is a Play staged rollout that starts at 10%", () => {
    expect(eas.submit.production.android).toEqual({
      track: "production",
      releaseStatus: "inProgress",
      rollout: 0.1,
    });
  });

  it("no store secret lives in the repo (the Play key is uploaded with eas credentials)", () => {
    const text = JSON.stringify(eas.submit);
    expect(text).not.toMatch(/serviceAccountKey|appleId|ascApiKey|password/i);
  });

  it("the store build is an app bundle with a store-managed build number", () => {
    expect(eas.build.production.android.buildType).toBe("app-bundle");
    expect(eas.build.production.autoIncrement).toBe(true);
    expect(eas.cli.appVersionSource).toBe("remote");
  });
});

describe("OTA channels and runtime version", () => {
  it("each build profile reads updates from its own channel", () => {
    for (const name of ["development", "preview", "production"]) {
      expect(eas.build[name].channel).toBe(name);
      expect(eas.build[name].env.APP_ENV).toBe(name);
    }
  });

  it("an update only reaches builds with the same native code (fingerprint)", () => {
    expect(appJson.runtimeVersion).toEqual({ policy: "fingerprint" });
    expect(appJson.plugins).toContain("expo-updates");
  });

  it("updates stay off until eas init gives a project id", () => {
    expect(configFor("production").updates).toEqual({ enabled: false });
  });

  it("with a project id: Expo's update server, checked on launch, never blocking the start", () => {
    const cfg = configFor("production", "11111111-2222-3333-4444-555555555555");
    expect(cfg.updates).toEqual({
      url: "https://u.expo.dev/11111111-2222-3333-4444-555555555555",
      checkAutomatically: "ON_LOAD",
      fallbackToCacheTimeout: 0,
    });
  });
});

describe("push (F2.6) build config", () => {
  it("expo-notifications plugin uses the brand colour and the app's 'default' channel", () => {
    const entry = appJson.plugins.find((p: unknown) => Array.isArray(p) && p[0] === "expo-notifications");
    expect(entry?.[1]).toEqual({ color: "#16213D", defaultChannel: "default" });
  });

  it("google-services.json is optional and never committed", () => {
    expect(fs.existsSync(path.join(ROOT, "google-services.json"))).toBe(false);
    const ignore = fs.readFileSync(path.join(ROOT, "..", ".gitignore"), "utf8");
    expect(ignore).toMatch(/^google-services\.json$/m);
    const cfg = configFor("production") as { android: Record<string, unknown> };
    expect(cfg.android.googleServicesFile).toBeUndefined();
  });

  it("an EAS file variable supplies it on the build machine", () => {
    process.env.GOOGLE_SERVICES_JSON = "/home/expo/workingdir/google-services.json";
    try {
      const cfg = configFor("production") as { android: Record<string, unknown> };
      expect(cfg.android.googleServicesFile).toBe("/home/expo/workingdir/google-services.json");
    } finally {
      delete process.env.GOOGLE_SERVICES_JSON;
    }
  });
});

describe("ota-update script", () => {
  it("npm scripts call it for preview and production", () => {
    expect(pkg.scripts["update:preview"]).toBe("node scripts/ota-update.js preview");
    expect(pkg.scripts["update:production"]).toBe("node scripts/ota-update.js production");
  });

  it("preview: staging URLs win over the PC's localhost .env, 100% of staff", () => {
    const plan = ota.otaPlan(eas, ["preview", "--message", "fix feed"], DEV_SHELL);
    expect(plan.env.EXPO_PUBLIC_API_URL).toBe("https://api.staging.gigssy.com");
    expect(plan.env.EXPO_PUBLIC_WS_URL).toBe("wss://api.staging.gigssy.com/v1/ws");
    expect(plan.env.APP_ENV).toBe("preview");
    expect(plan.env.PATH).toBe("/usr/bin");
    expect(plan.args).toEqual(["update", "--channel", "preview", "--message", "fix feed", "--non-interactive"]);
    expect(plan.rollout).toBe(100);
  });

  it("production: real API URLs and 10% of users unless told otherwise", () => {
    const plan = ota.otaPlan(eas, ["production", "-m", "fix feed"], DEV_SHELL);
    expect(plan.env.EXPO_PUBLIC_API_URL).toBe("https://api.gigssy.com");
    expect(plan.env.APP_ENV).toBe("production");
    expect(plan.args.slice(-2)).toEqual(["--rollout-percentage", "10"]);
  });

  it("production: an explicit percentage, or --full for everyone", () => {
    const half = ota.otaPlan(eas, ["production", "-m", "x", "--rollout-percentage", "50"], {});
    expect(half.args.slice(-2)).toEqual(["--rollout-percentage", "50"]);
    const full = ota.otaPlan(eas, ["production", "-m", "x", "--full"], {});
    expect(full.args).not.toContain("--rollout-percentage");
    expect(full.rollout).toBe(100);
  });

  it("refuses what would ship a broken or unlabelled update", () => {
    const bad: [string[], RegExp][] = [
      [["development", "-m", "x"], /preview or production/],
      [[], /preview or production/],
      [["production"], /--message/],
      [["production", "-m", "  "], /--message/],
      [["production", "-m", "x", "--rollout-percentage", "0"], /1 to 100/],
      [["production", "-m", "x", "--rollout-percentage", "12.5"], /1 to 100/],
      [["production", "-m", "x", "--full", "--rollout-percentage", "5"], /either/],
      [["production", "-m", "x", "--branch", "main"], /Unknown option/],
    ];
    for (const [argv, why] of bad) expect(() => ota.otaPlan(eas, argv, {})).toThrow(why);
  });

  it("refuses an eas.json whose release URL is not an https/wss Gigssy domain", () => {
    const broken = JSON.parse(JSON.stringify(eas));
    broken.build.production.env.EXPO_PUBLIC_API_URL = "http://localhost:8080";
    expect(() => ota.otaPlan(broken, ["production", "-m", "x"], {})).toThrow(/https\/wss/);
    broken.build.production.env.EXPO_PUBLIC_API_URL = "https://abc.supabase.co";
    expect(() => ota.otaPlan(broken, ["production", "-m", "x"], {})).toThrow(/https\/wss/);
  });

  it("quotes Windows arguments that contain spaces", () => {
    expect(ota.quoteForCmd("fix feed")).toBe('"fix feed"');
    expect(ota.quoteForCmd("--non-interactive")).toBe("--non-interactive");
    expect(ota.quoteForCmd('say "hi"')).toBe('"say ""hi"""');
  });
});
