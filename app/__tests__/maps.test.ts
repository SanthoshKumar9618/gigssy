/// <reference types="node" />
import fs from "fs";
import path from "path";
import { directionsUrl, mapsUrl } from "../src/lib/maps";

describe("mapsUrl", () => {
  it("opens Apple Maps over https on iPhone", () => {
    expect(mapsUrl(12.9716, 77.5946, "ios")).toBe("https://maps.apple.com/?ll=12.9716,77.5946");
  });

  it("opens Google Maps over https on Android", () => {
    expect(mapsUrl(12.9716, 77.5946, "android")).toBe("https://maps.google.com/?q=12.9716,77.5946");
  });
});

// A gig's location is private (BR-06): no link the app opens may send it in clear text.
// Local dev addresses (localhost, 10.0.2.2, LAN IPs) are allowed; they never leave the machine.
it("the app source opens no plain-http links to outside hosts", () => {
  const root = path.join(__dirname, "..");
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else if (/\.tsx?$/.test(name)) {
        const text = fs.readFileSync(full, "utf8");
        for (const m of text.matchAll(/http:\/\/([a-z0-9.-]+)/gi)) {
          const host = m[1].toLowerCase();
          if (!/^(localhost|127\.0\.0\.1|10\.0\.2\.2|192\.168\.|10\.)/.test(host) && host !== "")
            offenders.push(`${path.relative(root, full)}: ${m[0]}`);
        }
      }
    }
  };
  walk(path.join(root, "src"));
  walk(path.join(root, "app"));
  expect(offenders).toEqual([]);
});

it("directionsUrl starts directions to the point", () => {
  expect(directionsUrl(12.9716, 77.5946, "ios")).toBe("https://maps.apple.com/?daddr=12.9716,77.5946");
  expect(directionsUrl(12.9716, 77.5946, "android")).toBe(
    "https://www.google.com/maps/dir/?api=1&destination=12.9716,77.5946",
  );
});
