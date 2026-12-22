import { describe, expect, it, vi } from "vitest";
import { myMovizLatest, myMovizPageURL, parseMyMoviz, parseMyMovizPage, slugTitle } from "./mymoviz";

/** One row in the current (2026-12) layout. */
const row = (id: number, title: string, year?: number, imdb?: string, close = true) => `
<li data-idx="${id}" class="row" data-feed-row data-id="${id}">
<a class="r-pos pos" href="/movies/${id}/slug-${id}" tabindex="-1"><img src="${imdb ? `https://imgsources.cc/images/cover/39/${imdb}.jpg` : "/img/none.jpg"}" alt=""></a>
<div class="r-body"><h2 class="r-t"><a class="r-a" href="/movies/${id}/slug-${id}"><span class="en r-en" dir="ltr" data-title><span class="en-t">${title}</span>${year ? `<span class="en-y">(${year})</span>` : ""}</span><span class="r-sub"><span class="r-fa">عنوان</span></span></a></h2></div>
${close ? "</li>" : ""}`;

const rowsPage = (count: number, from = 1) =>
  `<main><ul class="feed">${Array.from({ length: count }, (_, i) => row(from + i, `Title ${from + i}`, 2026, `tt${String(9000000 + from + i)}`)).join("")}</ul>
  <section class="dub"><a href="/movies/99999/other-2024"><img src="/cover/tt0999999.jpg"></a></section></main>`;

describe("MyMoviz rows (current layout)", () => {
  const html = `<header><a href="/">home</a></header><ul class="feed">
    ${row(226273, "Crappy Birthday to You", 2026, "tt39379537")}
    <li data-idx="1" class="row" data-feed-row data-id="2">
      <span class="en r-en" data-title><span class="en-t">Tom &amp; Jerry&#039;s Day</span><span class="en-y r-y">(2025)</span></span>
      <a href="https://www.imdb.com/title/tt0113277/">7.1</a></li>
    ${row(3, "No Poster", undefined)}
  </ul>
  <section class="dub">${"<a href=\"/movies/77/x-2020\"><img src=\"/cover/tt0999999.jpg\"></a>"}</section>`;

  it("reads each row's title (entities decoded), year and IMDb id", () => {
    const page = parseMyMovizPage(html, "movie");
    expect(page.strategy).toBe("rows");
    expect(page.titles).toEqual([
      { kind: "movie", title: "Crappy Birthday to You", year: 2026, imdbID: "tt39379537", source: "MYMOVIZ" },
      { kind: "movie", title: "Tom & Jerry's Day", year: 2025, imdbID: "tt0113277", source: "MYMOVIZ" },
      { kind: "movie", title: "No Poster", year: undefined, imdbID: undefined, source: "MYMOVIZ" },
    ]);
  });

  it("never takes an id from the next row or from links after the list", () => {
    const unclosed = `${row(1, "Open Row", 2026, undefined, false)}${row(2, "Next", 2026, "tt1111111")}`;
    expect(parseMyMoviz(unclosed, "movie").map((t) => t.imdbID)).toEqual([undefined, "tt1111111"]);
    // The last row has no id; the poster in the section after the list must not become its id.
    expect(parseMyMoviz(html, "movie")[2].imdbID).toBeUndefined();
  });

  it("looks no further than 8000 characters into a row", () => {
    const long = `<li class="row" data-feed-row data-id="1"><span class="en-t">Long</span>${"x".repeat(8100)}<img src="/tt7654321.jpg"></li>`;
    expect(parseMyMoviz(long, "movie")[0]).toMatchObject({ title: "Long", imdbID: undefined });
  });

  it("reads TV rows the same way", () => {
    expect(parseMyMovizPage(row(5, "A Show", 2024, "tt5555555"), "tv").titles).toEqual([
      { kind: "tv", title: "A Show", year: 2024, imdbID: "tt5555555", source: "MYMOVIZ" },
    ]);
  });
});

describe("MyMoviz cards (old layout)", () => {
  it("still reads cards, and rows win when both are there", () => {
    const cards = `<a class="mv-card" href="/movies/225557/unit-23-reloaded-2024" title="Unit 23 Reloaded 2024">
      <img src="https://imgsources.cc/./images/cover/10/tt10303912.jpg"></a>`;
    expect(parseMyMovizPage(cards, "movie")).toEqual({
      strategy: "cards",
      titles: [{ kind: "movie", title: "Unit 23 Reloaded", year: 2024, imdbID: "tt10303912", source: "MYMOVIZ" }],
    });
    expect(parseMyMovizPage(`${row(1, "Row", 2026)}${cards}`, "movie").strategy).toBe("rows");
  });
});

describe("MyMoviz without a known layout", () => {
  const html = `<div class="hero"><a href="/genres/drama">Drama</a></div><div class="grid">
    <article><a href="/movies/501/the-long-walk-2025"><img src="/c/tt31874154.jpg"></a><a href="/movies/501/the-long-walk-2025">The Long Walk</a></article>
    <article><a href="/movies/502/heat"><img src="/c/none.jpg"></a></article>
    <article><a href="/movies/503/f-ck-de-familie-2026">x</a> <a href="https://www.imdb.com/title/tt1234567/">imdb</a></article>
    <article><a href="/tvshows/600/a-show-2024"><img src="/c/tt6000000.jpg"></a></article>
  </div>`;

  it("reads item links in order, each once, with the id up to the next item and the title from the slug", () => {
    expect(parseMyMovizPage(html, "movie")).toEqual({
      strategy: "generic",
      titles: [
        { kind: "movie", title: "The Long Walk", year: 2025, imdbID: "tt31874154", source: "MYMOVIZ" },
        { kind: "movie", title: "Heat", year: undefined, imdbID: undefined, source: "MYMOVIZ" },
        { kind: "movie", title: "F Ck De Familie", year: 2026, imdbID: "tt1234567", source: "MYMOVIZ" },
      ],
    });
  });

  it("reads show links for TV", () => {
    expect(parseMyMovizPage(html, "tv").titles).toEqual([{ kind: "tv", title: "A Show", year: 2024, imdbID: "tt6000000", source: "MYMOVIZ" }]);
  });

  it("takes only the first 10 items of a page (later sections are other lists)", () => {
    const many = Array.from({ length: 14 }, (_, i) => `<a href="/movies/${i + 1}/film-${i + 1}-2020">x</a>`).join("");
    const titles = parseMyMovizPage(many, "movie").titles;
    expect(titles).toHaveLength(10);
    expect(titles[9].title).toBe("Film 10");
  });

  it("looks no further than 4000 characters past an item's link for its id", () => {
    const far = `<a href="/movies/1/far-2020">x</a>${"y".repeat(4100)}<img src="/tt7654321.jpg">`;
    expect(parseMyMoviz(far, "movie")[0].imdbID).toBeUndefined();
  });

  it("finds nothing on a page with no titles", () => {
    expect(parseMyMovizPage("<html><body>Maintenance</body></html>", "movie")).toEqual({ strategy: undefined, titles: [] });
  });
});

describe("slug titles", () => {
  it("title-cases the words and takes a trailing year", () => {
    expect(slugTitle("crappy-birthday-to-you-2026")).toEqual(["Crappy Birthday To You", 2026]);
    expect(slugTitle("heat")).toEqual(["Heat", undefined]);
    expect(slugTitle("am%C3%A9lie-2001")).toEqual(["Amélie", 2001]);
    expect(slugTitle("2012")).toEqual(["2012", undefined]);
  });
});

describe("MyMoviz paging", () => {
  const base = "/proxy/mymoviz/main/latest-movies";

  it("builds page addresses", () => {
    expect(myMovizPageURL("movie", 1)).toBe(base);
    expect(myMovizPageURL("movie", 2)).toBe(`${base}?p=2`);
    expect(myMovizPageURL("tv", 3, "https://mymoviz.co")).toBe("https://mymoviz.co/tvshows/tv-latest?p=3");
  });

  it("reads pages until it has 24 titles", async () => {
    const fetchPage = vi.fn(async (url: string) => rowsPage(10, url.endsWith("p=3") ? 21 : url.endsWith("p=2") ? 11 : 1));
    const titles = await myMovizLatest("movie", fetchPage);
    expect(titles).toHaveLength(24);
    expect(titles[23].title).toBe("Title 24");
    expect(fetchPage.mock.calls.map((c) => c[0])).toEqual([base, `${base}?p=2`, `${base}?p=3`]);
  });

  it("stops at a page with fewer than 10 titles", async () => {
    const fetchPage = vi.fn(async (url: string) => (url.endsWith("p=2") ? rowsPage(4, 11) : rowsPage(10)));
    expect(await myMovizLatest("movie", fetchPage)).toHaveLength(14);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it("keeps what earlier pages gave when a later page fails", async () => {
    const fetchPage = vi.fn(async (url: string) => {
      if (url.endsWith("p=2")) throw new Error("MyMoviz 503");
      return rowsPage(10);
    });
    expect(await myMovizLatest("tv", fetchPage)).toHaveLength(10);
    expect(fetchPage.mock.calls[0][0]).toBe("/proxy/mymoviz/tvshows/tv-latest");
  });

  it("fails when the first page has no titles or can't be read", async () => {
    await expect(myMovizLatest("movie", async () => "<html></html>")).rejects.toThrow();
    await expect(myMovizLatest("movie", async () => { throw new Error("MyMoviz 500"); })).rejects.toThrow("MyMoviz 500");
  });
});
