import { describe, expect, it } from "vitest";
import { lookupSourcesFile, sourcesVersion } from "./sourcesFileLookup";

type Route = (url: URL, init: RequestInit) => Response;

function putio(files: object[], routes: Record<string, Route> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url: url.href, init });
    if (url.href.startsWith("https://api.put.io/v2/files/list")) return Response.json({ files });
    const route = routes[url.origin + url.pathname];
    if (route) return route(url, init);
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const file = (id: number, name: string, extra: object = {}) => ({ id, name, file_type: "TEXT", parent_id: 0, updated_at: "2026-12-01T10:00:00", ...extra });

describe("lookupSourcesFile", () => {
  it("no file → undefined", async () => {
    const { fetchImpl, calls } = putio([file(1, "movies", { file_type: "FOLDER" }), file(2, "notes.txt")]);
    expect(await lookupSourcesFile("tok", fetchImpl)).toBeUndefined();
    expect(calls).toHaveLength(1);
    const list = new URL(calls[0].url);
    expect(list.searchParams.get("parent_id")).toBe("0");
    expect(new Headers(calls[0].init.headers).get("authorization")).toBe("Bearer tok");
  });

  it("a folder with that name isn't the file", async () => {
    const { fetchImpl } = putio([file(3, "search-sources.json", { file_type: "FOLDER" })]);
    expect(await lookupSourcesFile("tok", fetchImpl)).toBeUndefined();
  });

  it("finds Search-Sources.json and downloads it through /files/<id>/url", async () => {
    const { fetchImpl, calls } = putio([file(2, "notes.txt"), file(42, "Search-Sources.json")], {
      "https://api.put.io/v2/files/42/url": () => Response.json({ url: "https://dl.put.io/files/42?oauth=x" }),
      "https://dl.put.io/files/42": () => new Response('{"version":1,"sources":[]}'),
    });
    expect(await lookupSourcesFile("tok", fetchImpl)).toEqual({ fileID: 42, updatedAt: "2026-12-01T10:00:00", text: '{"version":1,"sources":[]}' });
    expect(calls.map((c) => c.url)).toEqual([
      expect.stringMatching(/^https:\/\/api\.put\.io\/v2\/files\/list\?/),
      "https://api.put.io/v2/files/42/url",
      "https://dl.put.io/files/42?oauth=x",
    ]);
    expect(new Headers(calls[1].init.headers).get("authorization")).toBe("Bearer tok");
    // The download link carries its own access; the token isn't sent to it.
    expect(new Headers(calls[2].init.headers).get("authorization")).toBeNull();
  });

  it("put.io refusing the token rejects with status 401, without the token in the message", async () => {
    const fetchImpl = (async () => new Response('{"error_message":"invalid token"}', { status: 401 })) as unknown as typeof fetch;
    const error = await lookupSourcesFile("secret-tok", fetchImpl).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 401 });
    expect(String((error as Error).message)).not.toContain("secret-tok");
  });

  it("a network failure rejects with a status", async () => {
    const fetchImpl = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    await expect(lookupSourcesFile("tok", fetchImpl)).rejects.toMatchObject({ status: 0 });
  });

  it("a failed download rejects with its status", async () => {
    const { fetchImpl } = putio([file(42, "search-sources.json")], {
      "https://api.put.io/v2/files/42/url": () => Response.json({ url: "https://dl.put.io/files/42" }),
      "https://dl.put.io/files/42": () => new Response("gone", { status: 410 }),
    });
    const error = await lookupSourcesFile("tok", fetchImpl).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 410, message: "Couldn't download search-sources.json from put.io. Try Reload in a minute." });
    expect((error as Error).message).not.toMatch(/\d{3}/);
  });

  it("put.io answering with an error says so without the number", async () => {
    const fetchImpl = (async () => new Response("oops", { status: 503 })) as unknown as typeof fetch;
    const error = await lookupSourcesFile("tok", fetchImpl).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 503, message: "put.io couldn't list your files. Try Reload in a minute." });
  });

  it("a file over 1 MB isn't read", async () => {
    const { fetchImpl, calls } = putio([file(42, "search-sources.json", { size: 1_000_001 })]);
    await expect(lookupSourcesFile("tok", fetchImpl)).rejects.toMatchObject({ status: 413 });
    expect(calls).toHaveLength(1);
  });
});

describe("sourcesVersion", () => {
  it("is the file id and when it changed", () => {
    expect(sourcesVersion({ fileID: 7, updatedAt: "2026-12-01T00:00:00" })).toBe("7:2026-12-01T00:00:00");
  });
});
