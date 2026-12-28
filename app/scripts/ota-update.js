#!/usr/bin/env node
/**
 * Publish an OTA (over-the-air) JS update to one channel, with the right API URLs baked in.
 *
 *   npm run update:preview    -- --message "fix: feed crash"
 *   npm run update:production -- --message "fix: feed crash"              (10% of users first)
 *   npm run update:production -- --message "fix: feed crash" --rollout-percentage 50
 *   npm run update:production -- --message "fix: feed crash" --full       (everyone at once)
 *   add --dry-run to print what would run, without publishing
 *
 * Why not a bare `eas update`? The `env` blocks in eas.json apply to `eas build` only. An
 * `eas update` bundles on this PC (or in CI), so EXPO_PUBLIC_API_URL comes from your shell or
 * app/.env, which points at http://localhost:8080. A release build that gets such a bundle
 * fails its own safety check (src/config/env.ts) on launch, for every user on that channel.
 * This script copies the matching eas.json build profile's env into the process first;
 * Expo never overwrites a variable that is already set, so .env can't win.
 *
 * Plain Node (CommonJS, no TypeScript) so it runs with nothing but `node`, also in CI.
 * __tests__/release-config.test.ts checks otaPlan().
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const CHANNELS = ["preview", "production"];
const DEFAULT_PRODUCTION_ROLLOUT = 10;

/**
 * Work out the env and the `eas` arguments for one OTA publish. Pure: throws on bad input.
 * @param {any} easJson parsed eas.json
 * @param {string[]} argv [channel, ...flags]
 * @param {Record<string, string | undefined>} baseEnv usually process.env
 */
function otaPlan(easJson, argv, baseEnv) {
  const [channel, ...rest] = argv;
  if (!CHANNELS.includes(channel)) {
    throw new Error(
      `First argument must be ${CHANNELS.join(" or ")} (got "${channel ?? ""}"). ` +
        "Development builds load JS from your PC, they never take OTA updates."
    );
  }
  const profile = easJson.build && easJson.build[channel];
  if (!profile || profile.channel !== channel || !profile.env) {
    throw new Error(`eas.json build profile "${channel}" must exist with channel "${channel}" and an env block`);
  }

  let message;
  let rollout;
  let full = false;
  let dryRun = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--message" || a === "-m") message = rest[++i];
    else if (a === "--rollout-percentage") rollout = Number(rest[++i]);
    else if (a === "--full") full = true;
    else if (a === "--dry-run") dryRun = true;
    else throw new Error(`Unknown option "${a}"`);
  }
  if (!message || !message.trim()) throw new Error('--message "what this update fixes" is required');
  if (full && rollout !== undefined) throw new Error("Use either --full or --rollout-percentage, not both");
  if (rollout !== undefined && !(Number.isInteger(rollout) && rollout >= 1 && rollout <= 100)) {
    throw new Error("--rollout-percentage must be a whole number from 1 to 100");
  }
  // Production fixes reach 10% first unless you say otherwise; preview (staff) gets 100%.
  if (rollout === undefined && channel === "production" && !full) rollout = DEFAULT_PRODUCTION_ROLLOUT;
  if (rollout === 100) rollout = undefined;

  for (const key of ["EXPO_PUBLIC_API_URL", "EXPO_PUBLIC_WS_URL"]) {
    const url = profile.env[key];
    if (!url || !/^(https|wss):\/\//.test(url) || /supabase\.co/.test(url)) {
      throw new Error(`eas.json ${channel} ${key} must be an https/wss Gigssy domain (got "${url}")`);
    }
  }

  // Not in eas.json because it holds a key. Without it an update would take the map away from
  // phones that have one now (src/config/env.ts mapStyleFrom).
  if (!/^https:\/\/\S+$/.test(baseEnv.EXPO_PUBLIC_MAP_STYLE_URL ?? "")) {
    throw new Error("EXPO_PUBLIC_MAP_STYLE_URL (the MapTiler style address) must be set: in app/.env, or as a CI secret");
  }

  const args = ["update", "--channel", channel, "--message", message, "--non-interactive"];
  if (rollout !== undefined) args.push("--rollout-percentage", String(rollout));
  return { channel, env: { ...baseEnv, ...profile.env }, args, rollout: rollout ?? 100, dryRun };
}

/** One value from app/.env; this script runs before Expo reads that file. */
function fromDotEnv(text, name) {
  const line = text.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  return line ? line.slice(name.length + 1).trim().replace(/^["']|["']$/g, "") : undefined;
}

/** cmd.exe needs quotes around arguments with spaces (Node only runs .cmd through a shell). */
function quoteForCmd(arg) {
  return /[\s"&|<>^()]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg;
}

function main() {
  const root = path.join(__dirname, "..");
  const easJson = JSON.parse(fs.readFileSync(path.join(root, "eas.json"), "utf8"));
  let plan;
  try {
    const env = { ...process.env };
    const dotEnv = path.join(root, ".env");
    if (!env.EXPO_PUBLIC_MAP_STYLE_URL && fs.existsSync(dotEnv)) {
      env.EXPO_PUBLIC_MAP_STYLE_URL = fromDotEnv(fs.readFileSync(dotEnv, "utf8"), "EXPO_PUBLIC_MAP_STYLE_URL");
    }
    plan = otaPlan(easJson, process.argv.slice(2), env);
  } catch (e) {
    console.error(`ota-update: ${e.message}`);
    process.exit(2);
  }
  console.log(
    `ota-update: channel ${plan.channel}, ${plan.rollout}% of users, ` +
      `API ${plan.env.EXPO_PUBLIC_API_URL}, WS ${plan.env.EXPO_PUBLIC_WS_URL}`
  );
  console.log(`ota-update: eas ${plan.args.join(" ")}`);
  if (plan.dryRun) return;

  const win = process.platform === "win32";
  const options = { cwd: root, env: plan.env, stdio: "inherit" };
  const result = win
    ? spawnSync(["eas", ...plan.args].map(quoteForCmd).join(" "), { ...options, shell: true })
    : spawnSync("eas", plan.args, options);
  if (result.error) {
    console.error(`ota-update: could not start eas (${result.error.message}). Install it: npm install -g eas-cli`);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

module.exports = { otaPlan, fromDotEnv, quoteForCmd, CHANNELS, DEFAULT_PRODUCTION_ROLLOUT };

if (require.main === module) main();
