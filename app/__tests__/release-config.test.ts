/// <reference types="node" />
/**
 * F5.6 release settings: store submit profiles, staged rollout, OTA channels and the
 * ota-update script that pins the API URLs into an OTA bundle.
 */
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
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
  fromDotEnv: (text: string, name: string) => string | undefined;
};

const MAP = { EXPO_PUBLIC_MAP_STYLE_URL: "https://api.maptiler.com/maps/streets-v2/style.json?key=test-key" };

/** What a developer's PC has from app/.env: the local API. */
const DEV_SHELL = {
  PATH: "/usr/bin",
  EXPO_PUBLIC_API_URL: "http://localhost:8080",
  EXPO_PUBLIC_WS_URL: "ws://localhost:8080/v1/ws",
  ...MAP,
};

function configFor(env: string, projectId?: string, projectRoot = ROOT): Record<string, unknown> {
  const before = { APP_ENV: process.env.APP_ENV, EAS_PROJECT_ID: process.env.EAS_PROJECT_ID };
  process.env.APP_ENV = env;
  if (projectId) process.env.EAS_PROJECT_ID = projectId;
  else delete process.env.EAS_PROJECT_ID;
  try {
    let cfg: Record<string, unknown> = {};
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const make = require("../app.config").default;
      cfg = make({ config: appJson, projectRoot });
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
    for (const env of ["preview", "production"]) {
      expect(configFor(env).runtimeVersion).toEqual({ policy: "fingerprint" });
    }
    expect(appJson.plugins).toContain("expo-updates");
  });

  it("on a PC the version is fixed, so a phone gets its answer before it gives up (10 s)", () => {
    expect(configFor("development").runtimeVersion).toBe("development");
  });

  it("belongs to Gigssy's own Expo project, and app.json holds no computed copy (eas init wrote one)", () => {
    const { eas: project } = configFor("production").extra as { eas: { projectId: string } };
    expect(project.projectId).toBe("2e18ba91-4439-40f2-8858-5b791c6ecce0");
    expect(configFor("production").updates).toMatchObject({ url: `https://u.expo.dev/${project.projectId}` });
    expect(appJson.owner).toBe("santhosh6");
    expect(appJson.extra).toBeUndefined();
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

describe("maps in release builds (M8)", () => {
  const before = { EAS_BUILD: process.env.EAS_BUILD, STYLE: process.env.EXPO_PUBLIC_MAP_STYLE_URL };
  const on = (easBuild: string | undefined, style: string | undefined) => {
    if (easBuild) process.env.EAS_BUILD = easBuild;
    else delete process.env.EAS_BUILD;
    if (style) process.env.EXPO_PUBLIC_MAP_STYLE_URL = style;
    else delete process.env.EXPO_PUBLIC_MAP_STYLE_URL;
  };
  afterEach(() => on(before.EAS_BUILD, before.STYLE));

  it("Expo's build machine refuses a test or store build that would have no maps", () => {
    for (const style of [undefined, "http://x.test/style.json", "https://x.test/style.json?key=YOUR_KEY"]) {
      on("true", style);
      expect(() => configFor("production")).toThrow(/EXPO_PUBLIC_MAP_STYLE_URL/);
      expect(() => configFor("preview")).toThrow(/EXPO_PUBLIC_MAP_STYLE_URL/);
    }
    on("true", MAP.EXPO_PUBLIC_MAP_STYLE_URL);
    expect(configFor("production").name).toBe("Gigssy");
  });

  it("the message never repeats the address: it holds a key", () => {
    on("true", "http://x.test/style.json?key=secret-key");
    expect(() => configFor("production")).toThrow(expect.objectContaining({ message: expect.not.stringContaining("secret-key") }));
  });

  it("a PC without the address still starts, and so does a development build", () => {
    on(undefined, undefined);
    expect(configFor("production").name).toBe("Gigssy");
    on("true", undefined);
    expect(configFor("development").name).toBe("Gigssy Dev");
  });

  it("each build reads its own EAS variables", () => {
    for (const name of ["development", "preview", "production"]) expect(eas.build[name].environment).toBe(name);
  });

  it("asks for location only while the app is used, never in the background", () => {
    const [, location] = appJson.plugins.find((p: unknown) => Array.isArray(p) && p[0] === "expo-location");
    expect(location.isAndroidBackgroundLocationEnabled).toBe(false);
    expect(location.isIosBackgroundLocationEnabled).toBe(false);
    expect(JSON.stringify(appJson.android.permissions ?? [])).not.toMatch(/BACKGROUND_LOCATION/);
  });
});

describe("push (F2.6) build config", () => {
  it("expo-notifications plugin uses the brand colour and the app's 'default' channel", () => {
    const entry = appJson.plugins.find((p: unknown) => Array.isArray(p) && p[0] === "expo-notifications");
    expect(entry?.[1]).toEqual({
      icon: "./assets/images/notification-icon.png",
      color: "#003B99",
      defaultChannel: "default",
    });
  });

  it("google-services.json is optional and never committed", () => {
    // A PC that builds for push has the file, so ask git and use a folder of its own.
    expect(execFileSync("git", ["ls-files", "--", "google-services.json"], { cwd: ROOT, encoding: "utf8" })).toBe("");
    const ignore = fs.readFileSync(path.join(ROOT, "..", ".gitignore"), "utf8");
    expect(ignore).toMatch(/^google-services\.json$/m);
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "gigssy-config-"));
    const file = () => (configFor("production", undefined, folder) as { android: Record<string, unknown> }).android.googleServicesFile;
    try {
      expect(file()).toBeUndefined();
      fs.writeFileSync(path.join(folder, "google-services.json"), "{}");
      expect(file()).toBe("./google-services.json");
    } finally {
      fs.rmSync(folder, { recursive: true });
    }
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
    const half = ota.otaPlan(eas, ["production", "-m", "x", "--rollout-percentage", "50"], MAP);
    expect(half.args.slice(-2)).toEqual(["--rollout-percentage", "50"]);
    const full = ota.otaPlan(eas, ["production", "-m", "x", "--full"], MAP);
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
    for (const [argv, why] of bad) expect(() => ota.otaPlan(eas, argv, MAP)).toThrow(why);
  });

  it("refuses an eas.json whose release URL is not an https/wss Gigssy domain", () => {
    const broken = JSON.parse(JSON.stringify(eas));
    broken.build.production.env.EXPO_PUBLIC_API_URL = "http://localhost:8080";
    expect(() => ota.otaPlan(broken, ["production", "-m", "x"], MAP)).toThrow(/https\/wss/);
    broken.build.production.env.EXPO_PUBLIC_API_URL = "https://abc.supabase.co";
    expect(() => ota.otaPlan(broken, ["production", "-m", "x"], MAP)).toThrow(/https\/wss/);
  });

  it("refuses to publish without the map address: an update would remove the map from live phones", () => {
    for (const env of [{}, { EXPO_PUBLIC_MAP_STYLE_URL: "" }, { EXPO_PUBLIC_MAP_STYLE_URL: "http://x.in/style.json" }]) {
      expect(() => ota.otaPlan(eas, ["preview", "-m", "x"], env)).toThrow(/EXPO_PUBLIC_MAP_STYLE_URL/);
    }
    expect(ota.fromDotEnv("# note\r\nA=1\r\nMAP='https://x/y?key=1'\r\n", "MAP")).toBe("https://x/y?key=1");
    expect(ota.fromDotEnv("A=1", "MAP")).toBeUndefined();
  });

  it("quotes Windows arguments that contain spaces", () => {
    expect(ota.quoteForCmd("fix feed")).toBe('"fix feed"');
    expect(ota.quoteForCmd("--non-interactive")).toBe("--non-interactive");
    expect(ota.quoteForCmd('say "hi"')).toBe('"say ""hi"""');
  });
});
