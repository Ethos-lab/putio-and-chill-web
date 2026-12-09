import { afterEach, describe, expect, it, vi } from "vitest";
import { PutioClient } from "./putio";

afterEach(() => vi.unstubAllGlobals());

/** Records each request and answers with `body`. */
function stubFetch(body: unknown) {
  const calls: { url: string; method: string; body: string; auth: string }[] = [];
  vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
    calls.push({ url: String(url), method: init.method ?? "GET", body: init.body ? String(init.body) : "", auth: (init.headers as Record<string, string>).Authorization });
    return new Response(JSON.stringify(body), { status: 200 });
  });
  return calls;
}

describe("files/list", () => {
  it("asks for each video's length", async () => {
    const calls = stubFetch({ files: [], status: "OK" });
    await new PutioClient("t0ken").list(7);
    expect(new URL(calls[0].url).searchParams.get("video_metadata")).toBe("1");
  });
});

describe("start-from (put.io's documented endpoints)", () => {
  const putio = new PutioClient("t0ken");

  it("saves with POST files/{id}/start-from and a whole-second time", async () => {
    const calls = stubFetch({ status: "OK" });
    await putio.setStartFrom(42, 125.8);
    expect(calls).toEqual([{ url: "https://api.put.io/v2/files/42/start-from", method: "POST", body: "time=125", auth: "token t0ken" }]);
  });

  it("reads with GET files/{id}/start-from", async () => {
    const calls = stubFetch({ start_from: 1250, status: "OK" });
    expect(await putio.getStartFrom(42)).toBe(1250);
    expect(calls).toMatchObject([{ url: "https://api.put.io/v2/files/42/start-from", method: "GET", body: "" }]);
  });

  it("reads a missing position as 0", async () => {
    stubFetch({ status: "OK" });
    expect(await putio.getStartFrom(42)).toBe(0);
  });

  it("resets with POST files/{id}/start-from/delete", async () => {
    const calls = stubFetch({ status: "OK" });
    await putio.resetStartFrom(42);
    expect(calls).toMatchObject([{ url: "https://api.put.io/v2/files/42/start-from/delete", method: "POST" }]);
  });
});

describe("upload and fileBytes", () => {
  const putio = new PutioClient("t0ken");

  it("posts multipart to the upload host with the token and returns put.io's file", async () => {
    const seen: { url: string; method?: string; auth: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      seen.push({ url: String(url), method: init.method, auth: (init.headers as Record<string, string>).Authorization, body: init.body });
      return new Response(JSON.stringify({ file: { id: 9, name: "a.json" }, status: "OK" }), { status: 200 });
    });
    const file = await putio.upload(new Blob(["{}"]), "a.json", 5);
    expect(file).toEqual({ id: 9, name: "a.json" });
    expect(seen[0]).toMatchObject({ url: "https://upload.put.io/v2/files/upload", method: "POST", auth: "token t0ken" });
    const form = seen[0].body as FormData;
    expect(form.get("parent_id")).toBe("5");
    expect(form.get("filename")).toBe("a.json");
    expect((form.get("file") as File).name).toBe("a.json");
    expect(await (form.get("file") as File).text()).toBe("{}");
  });

  it("an answer that is a transfer is an error", async () => {
    stubFetch({ transfer: { id: 1 }, status: "OK" });
    await expect(putio.upload(new Blob(["x"]), "a.json", 0)).rejects.toThrow();
  });

  it("a refused upload throws put.io's status", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error_message: "no" }), { status: 401 }));
    await expect(putio.upload(new Blob(["x"]), "a.json", 0)).rejects.toMatchObject({ status: 401, message: "no" });
  });

  /** files/<id>/url answers with a link; the link answers with `download`. */
  function stubDownload(download: () => Response, urlStatus = 200) {
    vi.stubGlobal("fetch", async (url: URL | string) =>
      String(url).includes("/files/7/url") ? new Response(JSON.stringify(urlStatus === 200 ? { url: "https://dl.example/7" } : { error_message: "gone" }), { status: urlStatus }) : download());
  }

  it("reads the bytes", async () => {
    stubDownload(() => new Response(new Uint8Array([1, 2, 3])));
    expect([...(await putio.fileBytes(7, 10))!]).toEqual([1, 2, 3]);
  });

  it("is undefined when put.io answers 404 for the link or the download", async () => {
    stubDownload(() => new Response("x"), 404);
    expect(await putio.fileBytes(7, 10)).toBeUndefined();
    stubDownload(() => new Response("x", { status: 404 }));
    expect(await putio.fileBytes(7, 10)).toBeUndefined();
  });

  it("is undefined when the body exceeds maxBytes, however it announces itself", async () => {
    stubDownload(() => new Response(new Uint8Array(11)));
    expect(await putio.fileBytes(7, 10)).toBeUndefined();
    stubDownload(() => new Response(new Uint8Array(11), { headers: { "content-length": "11" } }));
    expect(await putio.fileBytes(7, 10)).toBeUndefined();
  });

  it("other failures throw", async () => {
    stubDownload(() => new Response("x", { status: 500 }));
    await expect(putio.fileBytes(7, 10)).rejects.toMatchObject({ status: 500 });
  });
});
