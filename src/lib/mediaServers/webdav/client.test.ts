import { describe, expect, it } from "vitest";
import { HttpError, ParseError } from "../http";
import { parseMultistatus, PROPFIND_BODY, WebDAVClient } from "./client";

const XML = `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:">
 <d:response><d:href>/dav/Movies/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
 <d:response><d:href>/dav/Movies/Sintel%20(2010)/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
 <d:response><d:href>https://nas.example.com/dav/Movies/Big%20Buck%20Bunny.mp4</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>1234</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
   <d:propstat><d:prop><d:getcontenttype/></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat></d:response>
 <D:response xmlns:D="DAV:"><D:href>/dav/Movies/caf%C3%A9.mkv</D:href><D:propstat><D:prop><D:resourcetype/></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
</d:multistatus>`;

/** A multistatus answer made of these hrefs (a trailing "/" makes a collection), as native's test helper. */
const multistatus = (hrefs: string[]) =>
  `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:">${hrefs.map((href) => {
    const type = href.endsWith("/") ? "<D:resourcetype><D:collection/></D:resourcetype>" : "<D:resourcetype/>";
    return `<D:response><D:href>${href}</D:href><D:propstat><D:prop>${type}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`;
  }).join("")}</D:multistatus>`;
const paths = (xml: string, base: string, folder: string) => parseMultistatus(xml, base, folder).map((e) => e.path + (e.isFolder ? "/" : ""));

describe("WebDAV", () => {
  it("parses a listing under any prefix, decoding names and leaving out the folder itself", () => {
    expect(parseMultistatus(XML, "/dav", "/Movies")).toEqual([
      { path: "/Movies/Sintel (2010)", name: "Sintel (2010)", isFolder: true },
      { path: "/Movies/Big Buck Bunny.mp4", name: "Big Buck Bunny.mp4", isFolder: false, size: 1234 },
      { path: "/Movies/café.mkv", name: "café.mkv", isFolder: false },
    ]);
  });
  it("PROPFIND with Depth 1, Basic auth and native's body; the address never carries the password", async () => {
    const seen: Request[] = [];
    const c = new WebDAVClient({ address: "https://nas.example.com/dav", username: "alex", password: "PW", fetch: async (i, init) => { seen.push(new Request(i as string, init)); return new Response(XML, { status: 207 }); } });
    await c.list("/Movies", 15000);
    expect(seen[0]!.method).toBe("PROPFIND");
    expect(seen[0]!.url).toBe("https://nas.example.com/dav/Movies/");
    expect(seen[0]!.headers.get("depth")).toBe("1");
    expect(seen[0]!.headers.get("content-type")).toMatch(/^application\/xml/);
    expect(seen[0]!.headers.get("authorization")).toBe(`Basic ${btoa("alex:PW")}`);
    expect(await seen[0]!.text()).toBe(PROPFIND_BODY);
    // Native encodes every character outside RFC 3986's unreserved set, parentheses too.
    expect(c.fileURL("/Movies/Sintel (2010)/Sintel (2010).mp4")).toBe("https://nas.example.com/dav/Movies/Sintel%20%282010%29/Sintel%20%282010%29.mp4");
  });
  it("Basic auth encodes UTF-8", () => {
    const c = new WebDAVClient({ address: "https://n", username: "zoë", password: "pässword", fetch: async () => new Response("") });
    expect(c.authorization()).toBe(`Basic ${btoa(String.fromCharCode(...new TextEncoder().encode("zoë:pässword")))}`);
  });
  it("a subtitle file bigger than the limit isn't read", async () => {
    const c = new WebDAVClient({ address: "https://n", fetch: async () => new Response("x".repeat(20), { headers: { "content-length": "20" } }) });
    await expect(c.readText("/a.srt", 10)).rejects.toThrow();
  });

  // Ports of native's WebDAVClientTests.

  it("the body asks for the four properties", () => {
    for (const p of ["resourcetype", "getcontentlength", "getlastmodified", "getcontenttype"]) expect(PROPFIND_BODY).toContain(`<D:${p}/>`);
  });
  it("files carry size and date; folders have no size", () => {
    const xml = `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:">
      <D:response><D:href>/movies/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype><D:getlastmodified>Thu, 29 Oct 2026 21:13:18 GMT</D:getlastmodified></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
      <D:response><D:href>/movies/Sintel%20%282010%29/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype><D:getcontentlength>4096</D:getcontentlength><D:getlastmodified>Thu, 29 Oct 2026 21:13:18 GMT</D:getlastmodified></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
      <D:response><D:href>/movies/Sintel%20%282010%29.mkv</D:href><D:propstat><D:prop><D:resourcetype/><D:getcontentlength>14625077</D:getcontentlength><D:getlastmodified>Thu, 29 Oct 2026 21:13:07 GMT</D:getlastmodified><D:getcontenttype>video/x-matroska</D:getcontenttype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
    </D:multistatus>`;
    expect(parseMultistatus(xml, "", "/movies/")).toEqual([
      { path: "/movies/Sintel (2010)", name: "Sintel (2010)", isFolder: true, modified: Date.UTC(2026, 9, 29, 21, 13, 18) },
      { path: "/movies/Sintel (2010).mkv", name: "Sintel (2010).mkv", isFolder: false, size: 14_625_077, modified: Date.UTC(2026, 9, 29, 21, 13, 7) },
    ]);
  });
  it("a server under a path has paths relative to it; a 404 propstat gives nothing", async () => {
    const xml = `<?xml version="1.0"?>
      <d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">
        <d:response><d:href>/remote.php/dav/files/amir/Movies/</d:href>
          <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
          <d:propstat><d:prop><d:getcontentlength/><d:getcontenttype/></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat>
        </d:response>
        <d:response><d:href>/remote.php/dav/files/amir/Movies/Dune%20Part%20Two%20%282024%29.mkv</d:href>
          <d:propstat><d:prop><d:resourcetype/><d:getcontentlength>42</d:getcontentlength>
            <d:getlastmodified>Tue, 05 Mar 2024 10:00:00 GMT</d:getlastmodified><d:getcontenttype>video/x-matroska</d:getcontenttype></d:prop>
            <d:status>HTTP/1.1 200 OK</d:status></d:propstat>
        </d:response>
        <d:response><d:href>/remote.php/dav/files/amir/Movies/Sub%20Folder/</d:href>
          <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
          <d:propstat><d:prop><d:getcontentlength>99</d:getcontentlength></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat>
        </d:response>
      </d:multistatus>`;
    const urls: string[] = [];
    const c = new WebDAVClient({ address: "https://cloud.example.com/remote.php/dav/files/amir", fetch: async (i) => { urls.push(String(i)); return new Response(xml, { status: 207 }); } });
    const entries = await c.list("/Movies/", 15000);
    expect(urls).toEqual(["https://cloud.example.com/remote.php/dav/files/amir/Movies/"]);
    expect(entries).toEqual([
      { path: "/Movies/Dune Part Two (2024).mkv", name: "Dune Part Two (2024).mkv", isFolder: false, size: 42, modified: Date.UTC(2024, 2, 5, 10) },
      { path: "/Movies/Sub Folder", name: "Sub Folder", isFolder: true },
    ]);
  });
  it("a default namespace, full-URL hrefs, odd encodings; a response whose own status isn't 2xx is left out", () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
      <multistatus xmlns="DAV:">
        <response><href>http://nas.local:8097/Films/</href>
          <propstat><prop><resourcetype><collection/></resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat></response>
        <response><href>http://nas.local:8097/Films/Am%C3%A9lie%20(2001).mp4</href>
          <propstat><prop><resourcetype/><getcontentlength> 7 </getcontentlength><getcontenttype>video/mp4</getcontenttype></prop>
          <status>HTTP/1.1 200 OK</status></propstat></response>
        <response><href>/Films/Raw Space [x] &amp; more.avi</href>
          <propstat><prop><resourcetype/></prop><status>HTTP/1.1 200 OK</status></propstat></response>
        <response><href>/Films/Gone.mkv</href><status>HTTP/1.1 404 Not Found</status></response>
      </multistatus>`;
    const entries = parseMultistatus(xml, "", "/Films/");
    expect(entries.map((e) => e.path)).toEqual(["/Films/Amélie (2001).mp4", "/Films/Raw Space [x] & more.avi"]);
    expect(entries[0]!.size).toBe(7);
    expect(entries.every((e) => !e.isFolder)).toBe(true);
  });
  it("a lowercase prefix, a prefix redeclared on nested elements, and a lock's href inside a property", () => {
    const xml = `<?xml version="1.0"?>
      <a:multistatus xmlns:a="DAV:"><a:response><a:href>/x/</a:href><a:propstat><a:prop>
      <a:resourcetype><b:collection xmlns:b="DAV:"/></a:resourcetype></a:prop><a:status>HTTP/1.1 200 OK</a:status></a:propstat></a:response>
      <a:response><a:href>/x/y/</a:href><a:propstat><a:prop><a:resourcetype><a:collection/></a:resourcetype>
      <a:lockdiscovery><a:activelock><a:lockroot><a:href>/elsewhere/</a:href></a:lockroot></a:activelock></a:lockdiscovery>
      </a:prop><a:status>HTTP/1.1 200 OK</a:status></a:propstat></a:response></a:multistatus>`;
    expect(paths(xml, "", "/x/")).toEqual(["/x/y/"]);
  });
  it("undeclared prefixes and CDATA still parse", () => {
    const xml = `<D:multistatus><D:response><D:href><![CDATA[/a/b.mp4]]></D:href><D:propstat><D:prop><D:resourcetype/>
      <D:getcontentlength>5</D:getcontentlength></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response></D:multistatus>`;
    expect(parseMultistatus(xml, "", "/a/")).toEqual([{ path: "/a/b.mp4", name: "b.mp4", isFolder: false, size: 5 }]);
  });
  it("a page that isn't WebDAV is a ParseError", async () => {
    const c = new WebDAVClient({ address: "https://n", fetch: async () => new Response("<html><body>hello") });
    await expect(c.list("/", 15000)).rejects.toBeInstanceOf(ParseError);
  });
  it("a server that leaves the folder itself out keeps its first child", () => {
    expect(paths(multistatus(["/movies/Dune/", "/movies/Sintel/", "/movies/a.mkv"]), "", "/movies/")).toEqual(["/movies/Dune/", "/movies/Sintel/", "/movies/a.mkv"]);
    // A child with the folder's own name isn't taken for the folder either.
    expect(paths(multistatus(["/movies/movies/", "/movies/b.mkv"]), "", "/movies/")).toEqual(["/movies/movies/", "/movies/b.mkv"]);
    expect(paths(multistatus(["/movies/", "/shows/"]), "", "/")).toEqual(["/movies/", "/shows/"]);
    expect(paths(multistatus(["/dav/movies/", "/dav/shows/"]), "/dav", "/")).toEqual(["/movies/", "/shows/"]);
    // With the folder itself (another spelling of the typed path), it's still left out.
    expect(paths(multistatus(["/dav/", "/dav/movies/"]), "/DAV", "/")).toEqual(["/movies/"]);
    expect(paths(multistatus(["/dav/movies/", "/dav/movies/x.mp4"]), "/DAV", "/movies/")).toEqual(["/movies/x.mp4"]);
  });
  it("a reverse proxy's prefix the address lacks is found from the first response", () => {
    expect(paths(multistatus(["/dav/", "/dav/movies/", "/dav/a.mkv"]), "", "/")).toEqual(["/movies/", "/a.mkv"]);
    expect(paths(multistatus(["/dav/movies/", "/dav/movies/x.mp4"]), "", "/movies/")).toEqual(["/movies/x.mp4"]);
    // Alone, it can't be told from a child: kept.
    expect(paths(multistatus(["/dav/"]), "", "/")).toEqual(["/dav/"]);
  });
  it("ancestors, siblings, deeper paths and repeats are left out", () => {
    expect(paths(multistatus(["/movies/", "/", "/shows/", "/movies/../", "/movies/a/b.mkv", "/movies/c.mkv", "/movies/c.mkv"]), "", "/movies/")).toEqual(["/movies/c.mkv"]);
  });
  it("members outside the address at the top mean a problem, not an empty library", () => {
    expect(() => parseMultistatus(multistatus(["/other/", "/elsewhere/a/", "/elsewhere/b.mp4"]), "/other", "/")).toThrow(ParseError);
    expect(parseMultistatus(multistatus(["/other/"]), "/other", "/")).toEqual([]);
  });
  it("401 is an HttpError naming only the service", async () => {
    const c = new WebDAVClient({ address: "https://nas.example.com", username: "u", password: "SECRET", fetch: async () => new Response("", { status: 401 }) });
    const e = await c.list("/", 15000).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(HttpError);
    expect((e as HttpError).status).toBe(401);
    expect(String(e)).not.toContain("SECRET");
    expect(String(e)).not.toContain("nas.example.com");
  });
  it("file URLs are percent-encoded under the base, and never carry a user", () => {
    const c = (address: string) => new WebDAVClient({ address, fetch: async () => new Response("") });
    expect(c("http://nas.local:8097").fileURL("/movies/Sintel (2010)/Sintel (2010).mkv")).toBe("http://nas.local:8097/movies/Sintel%20%282010%29/Sintel%20%282010%29.mkv");
    expect(c("https://h.example.com/dav/").fileURL("/a#b?c%.mkv")).toBe("https://h.example.com/dav/a%23b%3Fc%25.mkv");
    expect(c("https://me:pw@h.example.com/dav").fileURL("/a.mkv")).toBe("https://h.example.com/dav/a.mkv");
  });
  it("an empty username is no sign-in", () => {
    const c = (username?: string, password?: string) => new WebDAVClient({ address: "https://n", username, password, fetch: async () => new Response("") });
    expect(c("me@home", "p:w/d% ä").authorization()).toBe(`Basic ${btoa(String.fromCharCode(...new TextEncoder().encode("me@home:p:w/d% ä")))}`);
    expect(c("me").authorization()).toBe(`Basic ${btoa("me:")}`);
    expect(c().authorization()).toBeUndefined();
    expect(c("", "x").authorization()).toBeUndefined();
  });
  it("a file over the limit is refused, whether or not the server says its size", async () => {
    const big = new WebDAVClient({ address: "https://n", fetch: async () => new Response(new Uint8Array(11)) });
    await expect(big.readText("/big.srt", 10)).rejects.toBeInstanceOf(ParseError);
    const small = new WebDAVClient({ address: "https://n", fetch: async () => new Response("x") });
    expect(await small.readText("/a.srt", 10)).toBe("x");
  });
  it("a subtitle file in a legacy encoding is decoded as native does", async () => {
    const c = new WebDAVClient({ address: "https://n", fetch: async () => new Response(new Uint8Array([0x43, 0x61, 0x66, 0xe9, 0x20, 0x63, 0x72, 0xe8, 0x6d, 0x65])) });
    expect(await c.readText("/a.fr.srt", 100)).toBe("Café crème");
    expect(await c.readBytes("/a.fr.srt", 100)).toHaveLength(10);
  });
  it("an address that isn't a URL is a ParseError that names nothing of it", () => {
    let error: unknown;
    try { new WebDAVClient({ address: "alex:SECRET-123@ nas", fetch: async () => new Response("") }); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(ParseError);
    expect(String(error)).not.toContain("SECRET");
    expect(String(error)).not.toContain("nas");
  });
  it("a file is read signed in", async () => {
    const seen: Request[] = [];
    const c = new WebDAVClient({ address: "http://nas.local:8097", username: "u", password: "p", fetch: async (i, init) => { seen.push(new Request(i as string, init)); return new Response("1\n00:00:01,000 --> 00:00:02,000\nHi\n"); } });
    expect(await c.readText("/movies/Sintel (2010)/Sintel (2010).en.srt", 5 * 1_048_576)).toContain("Hi");
    expect(seen).toHaveLength(1);
    expect(seen[0]!.method).toBe("GET");
    expect(seen[0]!.url).toBe("http://nas.local:8097/movies/Sintel%20%282010%29/Sintel%20%282010%29.en.srt");
    expect(seen[0]!.headers.get("authorization")).toBe(`Basic ${btoa("u:p")}`);
  });
  it("chapter reads go to the file's URL with the header; other hosts get none", async () => {
    const seen: Request[] = [];
    const c = new WebDAVClient({ address: "https://nas.example.com/dav", username: "u", password: "p", fetch: async (i, init) => { seen.push(new Request(i as string, init)); return new Response("", { status: 206 }); } });
    const access = c.chapterAccess("/a b.mkv");
    const url = await access.originalURL();
    expect(url).toBe("https://nas.example.com/dav/a%20b.mkv");
    await access.fetch(url, { headers: { Range: "bytes=0-15" } });
    await access.fetch("https://elsewhere.example.com/x");
    expect(seen[0]!.headers.get("authorization")).toBe(`Basic ${btoa("u:p")}`);
    expect(seen[0]!.headers.get("range")).toBe("bytes=0-15");
    expect(seen[1]!.headers.get("authorization")).toBeNull();
  });
});
