import { describe, expect, it } from "vitest";
import { AddressError, isLocalHost, normalizeAddress, reachOf } from "./serverAddress";

describe("server addresses", () => {
  it.each([
    ["192.168.1.20:8096", "http://192.168.1.20:8096"],
    ["jellyfin.example.com", "https://jellyfin.example.com"],
    ["nas", "http://nas"],
    ["nas.local:5005/", "http://nas.local:5005"],
    ["https://jellyfin.example.com/jf///", "https://jellyfin.example.com/jf"],
    ["http://10.0.0.2:8096/?x=1#y", "http://10.0.0.2:8096"],
    ["https://alex:secret@dav.example.com/share", "https://dav.example.com/share"],
    ["  HTTPS://Plex.Example.com  ", "https://plex.example.com"],
    ["[::1]:8096", "http://[::1]:8096"],
  ])("%s → %s", (text, address) => { expect(normalizeAddress(text)).toBe(address); });

  it.each([["", "empty"], ["   ", "empty"], ["ftp://x.com", "invalid"], ["http://", "invalid"], ["http://jellyfin.example.com", "insecureRemote"]])(
    "%j is refused (%s)", (text, problem) => {
      expect(() => normalizeAddress(text)).toThrow(AddressError);
      try { normalizeAddress(text); } catch (e) { expect((e as AddressError).problem).toBe(problem); }
    });

  it("home-network hosts", () => {
    for (const h of ["localhost", "nas", "nas.local", "127.0.0.1", "10.1.2.3", "192.168.0.9", "169.254.1.1", "172.16.0.1", "172.31.255.255", "[::1]", "[fe80::1]", "[fd00::5]"]) expect(isLocalHost(h)).toBe(true);
    for (const h of ["172.32.0.1", "8.8.8.8", "example.com", "[2001:db8::1]"]) expect(isLocalHost(h)).toBe(false);
  });

  it("reach from an https page", () => {
    const page = { protocol: "https:" };
    expect(reachOf("https://jellyfin.example.com", page, false)).toBe("direct");
    expect(reachOf("https://192-168-1-20.abc.plex.direct:32400", page, false)).toBe("direct");
    expect(reachOf("http://192.168.1.20:8096", page, true)).toBe("localNetwork");
    expect(reachOf("http://nas.local:5005", page, true)).toBe("localNetwork");
    expect(reachOf("http://192.168.1.20:8096", page, false)).toBe("blocked");
    expect(reachOf("http://nas:5005", page, true)).toBe("blocked");
  });
  it("reach from an http page (the dev server): everything is direct", () => {
    expect(reachOf("http://nas:5005", { protocol: "http:" }, false)).toBe("direct");
  });
});
