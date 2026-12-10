import { describe, expect, it } from "vitest";
import { REACH_BLOCKED } from "../serverAddress";
import { JELLYFIN_TEXT, JellyfinSignIn } from "./signIn";

function server(o: { approveAfterPolls?: number; failPolls?: number; password?: string; serverID?: string } = {}) {
  let polls = 0;
  const f: typeof fetch = async (input, init) => {
    const req = new Request(input as string, init);
    const p = new URL(req.url).pathname;
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    if (p === "/System/Info/Public") return json({ ServerName: "Home", Id: o.serverID ?? "s1" });
    if (p === "/QuickConnect/Enabled") return json(true);
    if (p === "/QuickConnect/Initiate") return json({ Secret: "SEC", Code: "123456" });
    if (p === "/QuickConnect/Connect") {
      polls++;
      if (polls <= (o.failPolls ?? 0)) return json({}, 500);
      return json({ Authenticated: polls >= (o.approveAfterPolls ?? 1) });
    }
    if (p === "/Users/AuthenticateWithQuickConnect") return json({ AccessToken: "T", User: { Id: "u1", Name: "alex" }, ServerId: o.serverID ?? "s1" });
    if (p === "/Users/AuthenticateByName") {
      const body = await req.json() as { Pw: string };
      return body.Pw === (o.password ?? "pw") ? json({ AccessToken: "T", User: { Id: "u1", Name: "alex" }, ServerId: o.serverID ?? "s1" }) : json({}, 401);
    }
    return json({}, 404);
  };
  return { f, polls: () => polls };
}
const make = (f: typeof fetch, now = () => 0) => new JellyfinSignIn({ fetch: f, deviceID: "d", page: { protocol: "https:" }, localNetworkAccess: async () => true, sleep: async () => {}, now });

describe("Jellyfin sign-in", () => {
  it("address → choose (with the reach) → password → done", async () => {
    const s = make(server().f);
    await s.check("192.168.1.20:8096");
    expect(s.state).toEqual({ step: "choose", address: "http://192.168.1.20:8096", serverName: "Home", quickConnect: true, reach: "localNetwork" });
    await s.withPassword("alex", "pw");
    expect(s.state).toEqual({ step: "done", token: "T", server: { serverID: "s1", name: "Home", address: "http://192.168.1.20:8096", userID: "u1", userName: "alex" } });
  });
  it("a wrong password", async () => {
    const s = make(server().f);
    await s.check("https://jf.example.com");
    await s.withPassword("alex", "nope");
    expect(s.state).toEqual({ step: "failed", message: JELLYFIN_TEXT.wrongPassword, back: "choose" });
  });
  it("blocked addresses are refused before any request", async () => {
    let asked = 0;
    const s = new JellyfinSignIn({ fetch: async () => { asked++; return new Response("{}"); }, deviceID: "d", page: { protocol: "https:" }, localNetworkAccess: async () => false });
    await s.check("192.168.1.20:8096");
    expect(s.state).toEqual({ step: "failed", message: REACH_BLOCKED, back: "address" });
    expect(asked).toBe(0);
  });
  it("Quick Connect: the code, then approval", async () => {
    const srv = server({ approveAfterPolls: 3 });
    const s = make(srv.f);
    const seen: string[] = [];
    s.onChange = (st) => seen.push(st.step);
    await s.check("https://jf.example.com");
    await s.withQuickConnect();
    expect(seen).toContain("waiting");
    expect(s.state).toMatchObject({ step: "done", token: "T" });
    expect(srv.polls()).toBe(3);
  });
  it("Quick Connect shows the code while waiting", async () => {
    const s = make(server({ approveAfterPolls: 2 }).f);
    const states: unknown[] = [];
    s.onChange = (st) => states.push(st);
    await s.check("https://jf.example.com");
    await s.withQuickConnect();
    expect(states).toContainEqual({ step: "waiting", address: "https://jf.example.com", serverName: "Home", code: "123456" });
  });
  it("Quick Connect tolerates 2 failed polls, not 3", async () => {
    const a = make(server({ failPolls: 2, approveAfterPolls: 3 }).f);
    await a.check("https://jf.example.com");
    await a.withQuickConnect();
    expect(a.state.step).toBe("done");
    const b = make(server({ failPolls: 3 }).f);
    await b.check("https://jf.example.com");
    await b.withQuickConnect();
    expect(b.state).toEqual({ step: "failed", message: JELLYFIN_TEXT.quickConnectFailed, back: "choose" });
  });
  it("Quick Connect gives up after 300 s", async () => {
    let now = 0;
    const s = new JellyfinSignIn({ fetch: server({ approveAfterPolls: 1e9 }).f, deviceID: "d", page: { protocol: "https:" }, localNetworkAccess: async () => true, sleep: async () => { now += 3000; }, now: () => now });
    await s.check("https://jf.example.com");
    await s.withQuickConnect();
    expect(s.state).toEqual({ step: "failed", message: JELLYFIN_TEXT.codeTimedOut, back: "choose" });
  });
  it("polls every 3000 ms", async () => {
    const waits: number[] = [];
    const s = new JellyfinSignIn({ fetch: server({ approveAfterPolls: 2 }).f, deviceID: "d", page: { protocol: "https:" }, localNetworkAccess: async () => true, sleep: async (ms) => { waits.push(ms); }, now: () => 0 });
    await s.check("https://jf.example.com");
    await s.withQuickConnect();
    expect(waits).toEqual([3000, 3000]);
  });
  it("a new address stops a running poll (generation)", async () => {
    const s = make(server({ approveAfterPolls: 1e9 }).f);
    await s.check("https://jf.example.com");
    const running = s.withQuickConnect();
    await Promise.resolve();
    await s.check("https://other.example.com");
    await running;
    expect(s.state).toMatchObject({ step: "choose", address: "https://other.example.com" });
  });
  it("cancel stops a running poll and goes back to the choice", async () => {
    const s = new JellyfinSignIn({ fetch: server({ approveAfterPolls: 1e9 }).f, deviceID: "d", page: { protocol: "https:" }, localNetworkAccess: async () => true, sleep: () => new Promise((r) => setTimeout(r, 0)) });
    await s.check("https://jf.example.com");
    const running = s.withQuickConnect();
    await new Promise((r) => setTimeout(r, 5));
    s.cancel();
    await running;
    expect(s.state).toMatchObject({ step: "choose", address: "https://jf.example.com" });
  });
  it("bad and insecure addresses", async () => {
    const s = make(server().f);
    await s.check("   ");
    expect(s.state).toEqual({ step: "failed", message: JELLYFIN_TEXT.badAddress, back: "address" });
    await s.check("ftp://x");
    expect(s.state).toEqual({ step: "failed", message: JELLYFIN_TEXT.badAddress, back: "address" });
    await s.check("http://jf.example.com");
    expect(s.state).toEqual({ step: "failed", message: JELLYFIN_TEXT.insecure, back: "address" });
  });
  it("an unreachable server, and one that isn't Jellyfin", async () => {
    const down = make(async () => { throw new TypeError("Failed to fetch"); });
    await down.check("https://jf.example.com");
    expect(down.state).toEqual({ step: "failed", message: JELLYFIN_TEXT.unreachable, back: "address" });
    const other = make(async () => new Response("<html>"));
    await other.check("https://jf.example.com");
    expect(other.state).toEqual({ step: "failed", message: JELLYFIN_TEXT.unreachable, back: "address" });
  });
  it("Quick Connect off when the server can't say", async () => {
    const f: typeof fetch = async (input) => new URL(String(input)).pathname === "/System/Info/Public" ? new Response(JSON.stringify({ ServerName: "Home", Id: "s1" })) : new Response("", { status: 404 });
    const s = make(f);
    await s.check("https://jf.example.com");
    expect(s.state).toMatchObject({ step: "choose", quickConnect: false, reach: "direct" });
  });
  it("a server that never says who it is", async () => {
    const s = make(server({ serverID: "" }).f);
    await s.check("https://jf.example.com");
    await s.withPassword("alex", "pw");
    expect(s.state).toEqual({ step: "failed", message: JELLYFIN_TEXT.noIdentity, back: "choose" });
  });
  it("any other sign-in failure", async () => {
    const f: typeof fetch = async (input) => new URL(String(input)).pathname === "/System/Info/Public" ? new Response(JSON.stringify({ ServerName: "Home", Id: "s1" })) : new Response("", { status: 500 });
    const s = make(f);
    await s.check("https://jf.example.com");
    await s.withPassword("alex", "pw");
    expect(s.state).toEqual({ step: "failed", message: JELLYFIN_TEXT.couldntSignIn, back: "choose" });
  });
  it("back: from a failed sign-in to the server choice, and from a failed address to the address", async () => {
    const s = make(server().f);
    const seen: string[] = [];
    s.onChange = (st) => seen.push(st.step);
    await s.check("https://jf.example.com");
    await s.withPassword("alex", "nope");
    s.back();
    expect(s.state).toEqual({ step: "choose", address: "https://jf.example.com", serverName: "Home", quickConnect: true, reach: "direct" });
    expect(seen.at(-1)).toBe("choose");
    await s.withPassword("alex", "pw");
    expect(s.state).toMatchObject({ step: "done", token: "T" });
    await s.check("http://jf.example.com");
    s.back();
    expect(s.state).toEqual({ step: "address" });
  });
  it("back stops a running Quick Connect", async () => {
    const s = new JellyfinSignIn({ fetch: server({ approveAfterPolls: 1e9 }).f, deviceID: "d", page: { protocol: "https:" }, localNetworkAccess: async () => true, sleep: () => new Promise((r) => setTimeout(r, 0)) });
    await s.check("https://jf.example.com");
    const running = s.withQuickConnect();
    await new Promise((r) => setTimeout(r, 5));
    s.back();
    await running;
    expect(s.state).toMatchObject({ step: "choose", address: "https://jf.example.com" });
  });
  it("the texts are spec 2.14's", () => {
    expect(JELLYFIN_TEXT).toEqual({
      badAddress: "Enter the server's address, like 192.168.1.20:8096 or https://jellyfin.example.com.",
      insecure: "Use https:// for servers outside your home network.",
      unreachable: "Couldn't reach a Jellyfin server at that address.",
      wrongPassword: "Wrong username or password.",
      couldntSignIn: "Couldn't sign in. Check the address and try again.",
      codeTimedOut: "The code wasn't approved in time. Try again.",
      quickConnectFailed: "Quick Connect didn't work. Try again or sign in with your password.",
      noIdentity: "That server didn't identify itself.",
    });
  });
});
