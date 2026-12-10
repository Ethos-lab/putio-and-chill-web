import { describe, expect, it } from "vitest";
import { PlexPinSignIn, PLEX_TEXT, type PlexSignInState } from "./signIn";
import { PlexTV } from "./plexTV";

function fake(o: { claimOnPoll?: number; failPolls?: number; expireOnPoll?: number } = {}) {
  let polls = 0;
  const f: typeof fetch = async (input, init) => {
    const req = new Request(input as string, init);
    const p = new URL(req.url).pathname;
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    if (p === "/api/v2/pins") return json({ id: 7, code: "ABCD" });
    if (p === "/api/v2/pins/7") {
      polls++;
      if (polls <= (o.failPolls ?? 0)) return json({}, 500);
      if (o.expireOnPoll !== undefined && polls >= o.expireOnPoll) return json({}, 404);
      return json({ authToken: polls >= (o.claimOnPoll ?? 3) ? "TOK" : null });
    }
    if (p === "/api/v2/user") return json({ username: "alex", uuid: "u1" });
    if (p === "/api/v2/resources") return json([{ name: "Home", clientIdentifier: "m1", provides: "server", accessToken: "T1", connections: [] }]);
    return json({}, 404);
  };
  return { tv: new PlexTV({ deviceID: "d", fetch: f }), polls: () => polls };
}

describe("Plex PIN sign-in", () => {
  it("asking, the code, signing in, done with the user and servers; polls every 2000 ms", async () => {
    const waits: number[] = [];
    const srv = fake({ claimOnPoll: 3 });
    const s = new PlexPinSignIn({ tv: srv.tv, sleep: async (ms) => { waits.push(ms); }, now: () => 0 });
    const seen: PlexSignInState[] = [];
    s.onChange = (st) => seen.push(st);
    await s.start();
    expect(seen.map((x) => x.step)).toEqual(["asking", "code", "signingIn", "done"]);
    expect(seen[1]).toEqual({ step: "code", code: "ABCD" });
    expect(s.state).toEqual({
      step: "done", token: "TOK", account: { username: "alex", uuid: "u1" },
      servers: [{ serverID: "m1", name: "Home", accessToken: "T1", connections: [] }],
    });
    expect(waits).toEqual([2000, 2000, 2000]);
    expect(srv.polls()).toBe(3);
  });
  it("a 404 while polling is an expired code", async () => {
    const s = new PlexPinSignIn({ tv: fake({ expireOnPoll: 2 }).tv, sleep: async () => {}, now: () => 0 });
    await s.start();
    expect(s.state).toEqual({ step: "failed", message: PLEX_TEXT.expired });
  });
  it("gives up after 600 000 ms", async () => {
    let now = 0;
    const s = new PlexPinSignIn({ tv: fake({ claimOnPoll: 1e9 }).tv, sleep: async (ms) => { now += ms; }, now: () => now });
    await s.start();
    expect(s.state).toEqual({ step: "failed", message: PLEX_TEXT.expired });
    expect(now).toBe(600_000);
  });
  it("cancel during the poll stops it, with no state change after", async () => {
    const srv = fake({ claimOnPoll: 1e9 });
    const s = new PlexPinSignIn({ tv: srv.tv, sleep: () => new Promise((r) => setTimeout(r, 0)) });
    const seen: PlexSignInState[] = [];
    s.onChange = (st) => seen.push(st);
    const running = s.start();
    await new Promise((r) => setTimeout(r, 10));
    s.cancel();
    const count = seen.length;
    const polls = srv.polls();
    await running;
    await new Promise((r) => setTimeout(r, 10));
    expect(seen.length).toBe(count);
    expect(s.state).toEqual({ step: "code", code: "ABCD" });
    expect(srv.polls()).toBe(polls);
  });
  it("tolerates 3 failed polls in a row (as native), the 4th ends it", async () => {
    const a = new PlexPinSignIn({ tv: fake({ failPolls: 3, claimOnPoll: 4 }).tv, sleep: async () => {}, now: () => 0 });
    await a.start();
    expect(a.state.step).toBe("done");
    const b = new PlexPinSignIn({ tv: fake({ failPolls: 4 }).tv, sleep: async () => {}, now: () => 0 });
    await b.start();
    expect(b.state).toEqual({ step: "failed", message: PLEX_TEXT.failed });
  });
  it("a PIN that can't be made fails", async () => {
    const s = new PlexPinSignIn({ tv: new PlexTV({ deviceID: "d", fetch: async () => new Response("", { status: 500 }) }), sleep: async () => {} });
    await s.start();
    expect(s.state).toEqual({ step: "failed", message: PLEX_TEXT.failed });
  });
  it("a second start replaces the first", async () => {
    const s = new PlexPinSignIn({ tv: fake({ claimOnPoll: 1e9 }).tv, sleep: () => new Promise((r) => setTimeout(r, 0)) });
    const first = s.start();
    await new Promise((r) => setTimeout(r, 5));
    const second = s.start();
    await new Promise((r) => setTimeout(r, 5));
    s.cancel();
    await Promise.all([first, second]);
    expect(s.state.step).toBe("code");
  });
  it("texts", () => {
    expect(PLEX_TEXT).toEqual({
      asking: "Asking Plex for a code", enterCode: "Go to plex.tv/link and enter this code.", openLink: "Open plex.tv/link",
      waiting: "Waiting for you to enter it", expired: "The code expired. Try again.", failed: "Couldn't sign in to Plex. Try again.", link: "https://plex.tv/link",
    });
  });
});
