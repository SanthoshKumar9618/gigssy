import { lanHostFrom, resolveDevUrl } from "../src/config/env";

describe("dev API URL follows the PC's Wi-Fi IP", () => {
  it("swaps localhost for the IP Expo is serving from", () => {
    expect(resolveDevUrl("http://localhost:8080", "192.168.1.226:8081", true)).toBe(
      "http://192.168.1.226:8080"
    );
    expect(resolveDevUrl("ws://127.0.0.1:8080/v1/ws", "10.0.0.7:8081", true)).toBe(
      "ws://10.0.0.7:8080/v1/ws"
    );
  });

  it("new Wi-Fi, new IP, same .env", () => {
    const env = "http://localhost:8080";
    expect(resolveDevUrl(env, "192.168.1.226:8081", true)).toBe("http://192.168.1.226:8080");
    expect(resolveDevUrl(env, "172.20.10.3:8081", true)).toBe("http://172.20.10.3:8080");
  });

  it("never touches release builds, real domains, explicit IPs, or tunnels", () => {
    expect(resolveDevUrl("http://localhost:8080", "192.168.1.226:8081", false)).toBe(
      "http://localhost:8080"
    );
    expect(resolveDevUrl("https://api.gigssy.com", "192.168.1.226:8081", true)).toBe(
      "https://api.gigssy.com"
    );
    expect(resolveDevUrl("http://192.168.0.5:8080", "192.168.1.226:8081", true)).toBe(
      "http://192.168.0.5:8080"
    );
    expect(lanHostFrom("u.abc-anonymous-8081.exp.direct")).toBeNull();
    expect(resolveDevUrl("http://localhost:8080", null, true)).toBe("http://localhost:8080");
  });
});
