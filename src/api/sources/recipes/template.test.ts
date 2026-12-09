import { describe, expect, it } from "vitest";
import { pathEncode, renderTemplate, templateValues } from "./template";

describe("renderTemplate", () => {
  const values: Record<string, string> = { title: "Don't Look Up", type: "", quality: "1080p" };
  const lookup = (k: string) => values[k];
  it("keywords removes apostrophes and turns punctuation into spaces", () => {
    expect(renderTemplate("{title|keywords}", lookup)).toBe("Dont Look Up");
    expect(renderTemplate("q={query|keywords}", (k) => ({ query: "Grey's Anatomy S20E01" })[k])).toBe("q=Greys Anatomy S20E01");
  });
  it("upper and default", () => {
    expect(renderTemplate("[{type|upper|default:WEB}] [{quality|upper}]", lookup)).toBe("[WEB] [1080P]");
    expect(renderTemplate("[{type|upper|default:WEB}]", (k) => ({ type: "bluray" })[k])).toBe("[BLURAY]");
    expect(renderTemplate("[{type|upper|default:WEB}]", () => undefined)).toBe("[WEB]");
  });
  it("encodes values, not the template", () => {
    expect(renderTemplate("https://x.example/?q={title}", lookup, encodeURIComponent)).toBe("https://x.example/?q=Don't%20Look%20Up");
  });
  it("a missing or empty variable without a default fails", () => {
    expect(renderTemplate("{nope}", lookup)).toBeUndefined();
    expect(renderTemplate("{imdb}", () => "")).toBeUndefined();
  });
  it("text without variables is returned as is", () => {
    expect(renderTemplate("no variables", () => undefined)).toBe("no variables");
  });
  it("path encoding keeps / and :", () => {
    expect(renderTemplate("https://x.org/keywords:{query}:order/", (k) => ({ query: "Dune Part Two" })[k], pathEncode)).toBe(
      "https://x.org/keywords:Dune%20Part%20Two:order/",
    );
    expect(renderTemplate("https://x.org{detail}", (k) => ({ detail: "/post-detail/8a/x/" })[k], pathEncode)).toBe("https://x.org/post-detail/8a/x/");
  });
});

describe("templateValues", () => {
  it("episode", () => {
    const v = templateValues({ kind: "episode", title: "Severance", imdbID: "tt11280740", season: 2, episode: 4 }, 1);
    expect(v).toMatchObject({ query: "Severance S02E04", title: "Severance", imdb: "tt11280740", imdbDigits: "11280740", season: "2", episode: "4", page: "1" });
  });
  it("movie without an IMDb id", () => {
    const v = templateValues({ kind: "movie", title: "Dune: Part Two", year: 2024 }, 2);
    expect(v).toMatchObject({ query: "Dune Part Two 2024", title: "Dune Part Two", year: "2024", page: "2" });
    expect(v.imdb).toBeUndefined();
  });
  it("text has no title", () => {
    expect(templateValues({ kind: "text", text: "x" }).title).toBeUndefined();
  });
});
