/// <reference types="node" />
/**
 * Every real QueryClient made in a test must set `gcTime: Infinity`. Otherwise a finished
 * query or mutation leaves React Query's 5-minute garbage-collection timer running, Jest can't
 * exit ("did not exit one second after the test run" alone, "worker failed to exit
 * gracefully" in a full run). Found 10 Dec 2026 in invite, job-detail-screen and pano.
 */
import fs from "fs";
import path from "path";

const DIR = __dirname;

it("every test QueryClient disables garbage-collection timers", () => {
  const offenders: string[] = [];
  for (const file of fs.readdirSync(DIR)) {
    if (!/\.test\.tsx?$/.test(file) || file === path.basename(__filename)) continue;
    const text = fs.readFileSync(path.join(DIR, file), "utf8");
    for (const m of text.matchAll(/new QueryClient\(([^;]*?)\)\s*;/g)) {
      if (!/gcTime:\s*Infinity/.test(m[1])) offenders.push(file);
    }
  }
  expect(offenders).toEqual([]);
});
