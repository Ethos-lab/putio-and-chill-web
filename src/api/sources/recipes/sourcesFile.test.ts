import { describe, expect, it } from "vitest";
import native from "./fixtures/search-sources.json?raw";
import { decodeSourcesFile, MAX_SOURCES, recipeHosts, SOURCES_FILE_NAME, SourcesFileError } from "./sourcesFile";

const file = (...sources: unknown[]) => JSON.stringify({ version: 1, sources });
const simple = { id: "one", name: "One", type: "json", request: { url: "https://example.org/s?q={query}" }, fields: { name: "title" } };
const problem = (text: string) => decodeSourcesFile(text).problems[0];

describe("decodeSourcesFile", () => {
  it("reads the native file: six sources, no problems", () => {
    const f = decodeSourcesFile(native);
    expect(f.problems).toEqual([]);
    expect(f.sources.map((s) => s.id)).toEqual(["yts", "eztv", "apibay", "knaben", "torrentscsv", "torrentgalaxy"]);
    expect(f.sources[0].requests).toHaveLength(2);
    expect(f.sources[0].requests[0].hasIMDb).toBe(true);
    expect(f.sources[5].requests[0].redirects).toBe(false);
  });

  it("reads recipes with defaults", () => {
    const f = decodeSourcesFile(file(simple, { ...simple, id: "two" }));
    expect(f.problems).toEqual([]);
    expect(f.sources.map((s) => s.id)).toEqual(["one", "two"]);
    const one = f.sources[0];
    expect(one.tag).toBe("One");
    expect(one.kinds).toEqual(new Set(["movie", "episode", "season", "text"]));
    expect(one.match).toEqual({ mode: "name" });
    expect(one.requests[0].method).toBe("GET");
    expect(one.requests[0].redirects).toBe(true);
    expect(one.fields.name.paths).toEqual(["title"]);
    expect(one.fields.name.group).toBe(1);
    expect(one.trackers).toEqual([]);
  });

  it("names the file in its constants", () => {
    expect(SOURCES_FILE_NAME).toBe("search-sources.json");
    expect(MAX_SOURCES).toBe(30);
  });

  it("rejects another or missing version, and a file that is not an object", () => {
    expect(() => decodeSourcesFile('{"version": 2, "sources": []}')).toThrow(SourcesFileError);
    expect(() => decodeSourcesFile('{"version": 2, "sources": []}')).toThrow(/version 2/);
    expect(() => decodeSourcesFile('{"sources": []}')).toThrow(/version missing/);
    expect(() => decodeSourcesFile("[]")).toThrow(/should start with/);
    expect(() => decodeSourcesFile('{"version": 1}')).toThrow(/no "sources" list/);
    expect(() => decodeSourcesFile('{"version": 1, "sources": [], "extra": 1}')).toThrow(/unknown key “extra”/);
  });

  it("gives the 1-based line of a syntax error", () => {
    for (const [text, line] of [
      ['{\n"version": 1,\n"sources": [,]\n}', 3],
      ["{\n\n\n", 4],
      ['{"version": 1,\n"sources": [}', 2],
      ["not json", 1],
    ] as const) {
      try {
        decodeSourcesFile(text);
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(SourcesFileError);
        expect((e as SourcesFileError).line).toBe(line);
      }
    }
  });

  it("drops only a recipe with an unknown key, and says which", () => {
    const typo = { ...simple, id: "two", feilds: simple.fields } as Record<string, unknown>;
    delete typo.fields;
    const f = decodeSourcesFile(file(simple, typo));
    expect(f.sources.map((s) => s.id)).toEqual(["one"]);
    expect(f.problems).toHaveLength(1);
    expect(f.problems[0].sourceID).toBe("two");
    expect(f.problems[0].message).toContain("feilds");
  });

  it("drops a recipe with an unknown key (colour)", () => {
    const f = decodeSourcesFile(file({ ...simple, id: "a", colour: 1 }, { ...simple, id: "b" }));
    expect(f.sources.map((s) => s.id)).toEqual(["b"]);
    expect(f.problems[0]).toMatchObject({ sourceID: "a" });
    expect(f.problems[0].message).toContain("colour");
  });

  it("refuses http: addresses", () => {
    const f = decodeSourcesFile(file({ ...simple, request: { url: "http://example.org/s" } }));
    expect(f.sources).toEqual([]);
    expect(f.problems[0].message).toContain("https://");
  });

  it("refuses a template in the host part", () => {
    expect(problem(file({ ...simple, request: { url: "https://{query}.example/" } })).message).toContain("host");
    expect(problem(file({ ...simple, request: { url: "https://a{query}.example/" } })).message).toContain("host");
  });

  it("refuses a duplicate id and more than 30 sources", () => {
    const dup = decodeSourcesFile(file(simple, simple));
    expect(dup.sources).toHaveLength(1);
    expect(dup.problems[0].message).toContain("already");
    const many = Array.from({ length: 31 }, (_, i) => ({ ...simple, id: `s${i + 1}` }));
    const big = decodeSourcesFile(file(...many));
    expect(big.sources).toHaveLength(30);
    expect(big.problems.map((p) => p.sourceID)).toEqual(["s31"]);
  });

  it("html needs rows, and a bad regex is reported", () => {
    const html = { id: "h", name: "H", type: "html", request: { url: "https://example.org/" }, fields: { name: { regex: "<a>(.*?)</a>" } } };
    expect(problem(file(html)).message).toContain("rows");
    const bad = { ...html, rows: { split: "<tr" }, fields: { name: { regex: "(unclosed" } } };
    expect(problem(file(bad)).message).toContain("regex");
    expect(decodeSourcesFile(file({ ...html, rows: { split: "<tr" } })).problems).toEqual([]);
  });

  it("needs a name field, a request (or torznab), a known type", () => {
    expect(problem(file({ ...simple, fields: {} })).message).toContain("name");
    expect(problem(file({ ...simple, request: undefined })).message).toContain("request");
    expect(problem(file({ ...simple, type: "xml" })).message).toContain("json, html or torznab");
    expect(problem(file({ id: "t", name: "T", type: "torznab" })).message).toContain("torznab");
    expect(problem(file({ ...simple, fields: { name: "n", nope: "x" } })).message).toContain("Unknown field");
  });

  it("request alternatives and body", () => {
    const recipe = {
      id: "p", name: "P", type: "json", kinds: ["movie"],
      request: [
        { when: { hasIMDb: true }, url: "https://example.org/a", query: { limit: 5 } },
        { method: "post", url: "https://example.org/b", body: { q: "{query}", size: 50, safe: true } },
      ],
      fields: { name: ["title", "filename"] },
    };
    const f = decodeSourcesFile(file(recipe));
    expect(f.problems).toEqual([]);
    const source = f.sources[0];
    expect(source.kinds).toEqual(new Set(["movie"]));
    expect(source.requests.map((r) => r.hasIMDb)).toEqual([true, undefined]);
    expect(source.requests[0].query).toEqual({ limit: "5" });
    expect(source.requests[1].method).toBe("POST");
    expect(source.requests[1].body).toEqual({ q: "{query}", size: 50, safe: true });
    expect(source.fields.name.paths).toEqual(["title", "filename"]);
  });

  it("reads match as a string or an object, exclude rules and the field options", () => {
    const f = decodeSourcesFile(
      file({
        ...simple,
        match: { mode: "titleField", title: "t", year: "y", unlessIMDb: true },
        exclude: [{ field: "a", equals: "x" }, { field: "b", between: [1, 2] }, { field: "c", in: ["p", "q"] }],
        fields: { name: { path: "n", textGroup: 2, unitGroup: 3, regex: "(a)(b)", after: "id", sizeText: true, text: true, firstWithText: true } },
        parsed: { title: "t", codec: { field: "c", map: { H264: "x264" }, default: "x265" } },
      }),
    );
    expect(f.problems).toEqual([]);
    const s = f.sources[0];
    expect(s.match).toEqual({ mode: "titleField", title: "t", year: "y", unlessIMDb: true });
    expect(s.exclude).toEqual([{ field: "a", equals: "x" }, { field: "b", between: [1, 2] }, { field: "c", in: ["p", "q"] }]);
    expect(s.fields.name).toMatchObject({ paths: ["n"], textGroup: 2, unitGroup: 3, after: "id", sizeText: true, text: true, firstWithText: true });
    expect(s.parsed).toEqual({ title: "t", codec: { field: "c", map: { h264: "x264" }, fallback: "x265" } });
    expect(decodeSourcesFile(file({ ...simple, match: "episodeFields" })).sources[0].match).toEqual({ mode: "episodeFields" });
    expect(problem(file({ ...simple, match: "titleField" })).message).toContain("title");
    expect(problem(file({ ...simple, match: "bogus" })).message).toContain("match");
  });

  it("trackers come from the file", () => {
    const text = JSON.stringify({ version: 1, trackers: ["udp://t.example:1337/announce"], sources: [simple] });
    expect(decodeSourcesFile(text).sources[0].trackers).toEqual(["udp://t.example:1337/announce"]);
    expect(decodeSourcesFile(file(simple)).sources[0].trackers).toEqual([]);
    expect(() => decodeSourcesFile('{"version": 1, "trackers": ["javascript:x"], "sources": []}')).toThrow(/trackers/);
  });

  it("gives a problem the line where its recipe starts", () => {
    const text = '{"version": 1, "sources": [\n{"id": "a", "name": "A", "type": "json", "colour": 1},\n{"id": "b", "name": "B", "type": "xml"}\n]}';
    const f = decodeSourcesFile(text);
    expect(f.problems.map((p) => [p.sourceID, p.line])).toEqual([["a", 2], ["b", 3]]);
  });

  it("lists a recipe's hosts", () => {
    const f = decodeSourcesFile(native);
    expect([...recipeHosts(f.sources.find((s) => s.id === "torrentgalaxy")!)]).toEqual(["torrentgalaxy.info"]);
    expect([...recipeHosts(f.sources.find((s) => s.id === "apibay")!)]).toEqual(["apibay.org"]);
  });

  it("lists hosts of detail and file-list addresses, lowercase, without port or login", () => {
    const f = decodeSourcesFile(
      file({ ...simple, request: { url: "https://Example.ORG:8443/s" }, detail: { url: "https://user@Detail.example/{id}", infoHash: [] }, fileList: { url: "https://files.example/x", name: "n", size: "s" } }),
    );
    expect(f.problems).toEqual([]);
    expect([...recipeHosts(f.sources[0])].sort()).toEqual(["detail.example", "example.org", "files.example"]);
  });
});
