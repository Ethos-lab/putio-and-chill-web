import { beforeEach, describe, expect, it } from "vitest";
import { memoryLocalStorage } from "../../lib/testStorage";
import { MediaServerStore } from "../../lib/mediaServers/store";
import { serverWrites } from "../../lib/mediaServers/storeWrites";
import { fakeWebDAV } from "../../lib/mediaServers/webdav/testServer";
import { saveWebDAV, type WebDAVFormDeps } from "./webdavForm";

const K = { list: "t.list", secrets: "t.secrets", device: "t.device" };
const https = { protocol: "https:" };

describe("the WebDAV form (native WebDAVSetup)", () => {
  let store: MediaServerStore;
  beforeEach(() => {
    memoryLocalStorage();
    store = new MediaServerStore(K);
  });
  const deps = (fetch: typeof globalThis.fetch, extra: Partial<WebDAVFormDeps> = {}): WebDAVFormDeps => ({
    store, fetch, page: https, localNetworkAccess: async () => false, newID: () => "id-1", ...extra,
  });
  const form = (o: Partial<{ address: string; name: string; username: string; password: string }> = {}) =>
    ({ address: "https://dav.example.com/", name: "", username: "alex", password: "fake", ...o });

  it("adds a server after listing its top folder; the name defaults to the host; the password is kept apart", async () => {
    const server = fakeWebDAV({ username: "alex", password: "fake" });
    expect(await saveWebDAV(form(), undefined, deps(server.fetch))).toEqual({ key: "dav:id-1" });
    expect(server.listed()).toEqual(["/"]);
    expect(store.value.webdav).toEqual([{ id: "id-1", name: "dav.example.com", address: "https://dav.example.com", username: "alex", hasPassword: true }]);
    expect(store.secret("webdav.id-1")).toBe("fake");
  });
  it("a typed name is kept; without a username nothing is signed in and no password is stored", async () => {
    const server = fakeWebDAV();
    expect(await saveWebDAV(form({ name: "  NAS ", username: " ", password: "typed" }), undefined, deps(server.fetch))).toEqual({ key: "dav:id-1" });
    expect(server.requests[0]!.authorization).toBeNull();
    expect(store.value.webdav[0]).toEqual({ id: "id-1", name: "NAS", address: "https://dav.example.com", hasPassword: false });
    expect(store.secret("webdav.id-1")).toBeUndefined();
  });
  it("says what's wrong, and saves nothing", async () => {
    const server = fakeWebDAV({ username: "alex", password: "fake" });
    expect(await saveWebDAV(form({ password: "nope" }), undefined, deps(server.fetch))).toEqual({ error: "Wrong username or password." });
    expect(await saveWebDAV(form({ username: "" }), undefined, deps(server.fetch))).toEqual({ error: "This server needs a username and password." });
    expect(await saveWebDAV(form({ address: "" }), undefined, deps(server.fetch))).toEqual({ error: "Enter the server's address, like 192.168.1.20:5005 or https://dav.example.com." });
    expect(await saveWebDAV(form({ address: "http://example.com" }), undefined, deps(server.fetch))).toEqual({ error: "Use https:// for servers outside your home network." });
    expect(await saveWebDAV(form({ address: "https://dav.example.com/missing" }), undefined, deps(server.fetch))).toEqual({ error: "Nothing is at that address. Check the path." });
    const notDAV: typeof fetch = async () => new Response("<html>hi</html>", { status: 200 });
    expect(await saveWebDAV(form(), undefined, deps(notDAV))).toEqual({ error: "That address answered, but it isn't a WebDAV server." });
    const down: typeof fetch = async () => { throw new TypeError("Failed to fetch"); };
    expect(await saveWebDAV(form(), undefined, deps(down))).toEqual({ error: "Couldn't read this server from the browser. It may be off, on another network, or not allow this site (CORS)." });
    const broken: typeof fetch = async () => new Response("", { status: 500 });
    expect(await saveWebDAV(form(), undefined, deps(broken))).toEqual({ error: "Couldn't reach a WebDAV server at that address." });
    expect(store.value.webdav).toEqual([]);
  });
  it("http:// from a secure page: refused without Local Network Access, sent as a local request with it", async () => {
    const server = fakeWebDAV();
    expect(await saveWebDAV(form({ address: "192.168.1.20:5005", username: "" }), undefined, deps(server.fetch)))
      .toEqual({ error: "This browser can't reach http:// addresses from a secure page. Use the server's https:// address." });
    expect(server.requests).toEqual([]);
    let init: RequestInit | undefined;
    const spy: typeof fetch = (input, i) => { init = i; return server.fetch(input, i); };
    expect(await saveWebDAV(form({ address: "192.168.1.20:5005", username: "" }), undefined, deps(spy, { localNetworkAccess: async () => true }))).toEqual({ key: "dav:id-1" });
    expect((init as { targetAddressSpace?: string }).targetAddressSpace).toBe("local");
    expect(store.value.webdav[0]!.address).toBe("http://192.168.1.20:5005");
  });
  it("a cancelled check saves nothing and says nothing", async () => {
    const abort = new AbortController();
    let asked = 0;
    const hang: typeof fetch = (_input, init) => new Promise((_resolve, reject) => {
      asked += 1;
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      setTimeout(() => abort.abort(), 0);
    });
    const saving = saveWebDAV(form(), undefined, deps(hang, { signal: abort.signal }));
    expect(await saving).toBeUndefined();
    expect(asked).toBe(1);
    expect(store.value.webdav).toEqual([]);
    // Cancelled before it was sent: not sent.
    expect(await saveWebDAV(form(), undefined, deps(hang, { signal: abort.signal }))).toBeUndefined();
    expect(asked).toBe(1);
  });

  describe("editing (the address stays)", () => {
    const old = { id: "d1", name: "NAS", address: "https://dav.example.com", username: "alex" };
    beforeEach(() => { serverWrites(store).addWebDAV(old, "fake"); });

    it("a new name only: not checked, the password kept", async () => {
      const server = fakeWebDAV({ username: "alex", password: "fake" });
      expect(await saveWebDAV(form({ address: "https://ignored.example.com", name: "Attic", password: "" }), store.value.webdav[0], deps(server.fetch))).toEqual({ key: "dav:d1" });
      expect(server.requests).toEqual([]);
      expect(store.value.webdav).toEqual([{ ...old, name: "Attic", hasPassword: true }]);
      expect(store.secret("webdav.d1")).toBe("fake");
    });
    it("an empty name becomes the host", async () => {
      await saveWebDAV(form({ name: " ", password: "" }), store.value.webdav[0], deps(fakeWebDAV().fetch));
      expect(store.value.webdav[0]!.name).toBe("dav.example.com");
    });
    it("a new password is checked first; a wrong one changes nothing", async () => {
      const server = fakeWebDAV({ username: "alex", password: "new" });
      expect(await saveWebDAV(form({ name: "NAS", password: "wrong" }), store.value.webdav[0], deps(server.fetch))).toEqual({ error: "Wrong username or password." });
      expect(store.secret("webdav.d1")).toBe("fake");
      expect(await saveWebDAV(form({ name: "NAS", password: "new" }), store.value.webdav[0], deps(server.fetch))).toEqual({ key: "dav:d1" });
      expect(store.secret("webdav.d1")).toBe("new");
    });
    it("another user with an empty password is checked, and saved as needing none", async () => {
      const server = fakeWebDAV({ username: "sam", password: "" });
      expect(await saveWebDAV(form({ name: "NAS", username: "sam", password: "" }), store.value.webdav[0], deps(server.fetch))).toEqual({ key: "dav:d1" });
      expect(server.listed()).toEqual(["/"]);
      expect(store.value.webdav[0]).toEqual({ ...old, username: "sam", hasPassword: false });
      expect(store.secret("webdav.d1")).toBeUndefined();
    });
    it("clearing the username forgets the password", async () => {
      expect(await saveWebDAV(form({ name: "NAS", username: "", password: "" }), store.value.webdav[0], deps(fakeWebDAV().fetch))).toEqual({ key: "dav:d1" });
      expect(store.value.webdav[0]).toEqual({ id: "d1", name: "NAS", address: "https://dav.example.com", hasPassword: false });
      expect(store.secret("webdav.d1")).toBeUndefined();
    });
    it("a server whose password is gone needs it typed", async () => {
      store.save(store.value, {});
      expect(await saveWebDAV(form({ name: "NAS", password: "" }), store.value.webdav[0], deps(fakeWebDAV().fetch))).toEqual({ error: "Enter the password to sign in again." });
    });
  });
});
