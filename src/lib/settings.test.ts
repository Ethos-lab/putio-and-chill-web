import { beforeEach, describe, expect, it, vi } from "vitest";

function storage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as Storage;
}

beforeEach(() => { vi.resetModules(); storage(); });

describe("settings", () => {
  it("keeps saved sources by id and enabled, dropping chill and names", async () => {
    storage({ "pc.settings.v1": JSON.stringify({ sources: [{ id: "chill", name: "chill", enabled: true }, { id: "yts", name: "YTS", enabled: false }] }) });
    const { loadSettings } = await import("./settings");
    expect(loadSettings().sources).toEqual([{ id: "yts", enabled: false }]);
  });

  it("defaults to no saved sources, every source on, and keepOneVersion", async () => {
    const { loadSettings, isSourceOn } = await import("./settings");
    expect(loadSettings().sources).toEqual([]);
    expect(isSourceOn(loadSettings(), "anything")).toBe(true);
    expect(loadSettings().keepOneVersion).toBe(true);
  });

  it("keeps the MDBList key off until typed, and saved across loads", async () => {
    const { loadSettings, updateSettings } = await import("./settings");
    expect(loadSettings().mdblistKey).toBeNull();
    updateSettings({ mdblistKey: "test-key" });
    vi.resetModules();
    expect((await import("./settings")).loadSettings().mdblistKey).toBe("test-key");
  });

  it("setSourceOn turns one off and on, and saves it", async () => {
    const { loadSettings, isSourceOn, setSourceOn } = await import("./settings");
    setSourceOn("x", false);
    expect(isSourceOn(loadSettings(), "x")).toBe(false);
    expect(JSON.parse(localStorage.getItem("pc.settings.v1")!).sources).toEqual([{ id: "x", enabled: false }]);
    setSourceOn("x", true);
    expect(isSourceOn(loadSettings(), "x")).toBe(true);
  });
});

describe("personal settings", () => {
  it("lists the personal keys", async () => {
    const { PERSONAL_KEYS } = await import("./settings");
    expect([...PERSONAL_KEYS].sort()).toEqual(["askForRating", "audioLanguage", "autoPlayCountdown", "autoPlayNextEpisode", "defaultResolution", "oneTapGet", "skipIntros", "smartGet", "subtitleLanguage", "subtitleLanguages", "subtitleStyle"]);
  });

  it("skipIntros is off by default", async () => {
    storage({});
    const { loadSettings } = await import("./settings");
    expect(loadSettings().skipIntros).toBe(false);
  });

  it("askForRating is on by default", async () => {
    storage({});
    const { loadSettings } = await import("./settings");
    expect(loadSettings().askForRating).toBe(true);
  });

  it("an older save's one subtitle language becomes the list", async () => {
    storage({ "pc.settings.v1": JSON.stringify({ subtitleLanguage: "fr" }) });
    const { loadSettings } = await import("./settings");
    expect(loadSettings().subtitleLanguages).toEqual(["fr"]);
    expect(loadSettings().subtitleLanguage).toBe("fr");
  });

  it("defaults to no subtitle languages", async () => {
    const { loadSettings } = await import("./settings");
    expect(loadSettings().subtitleLanguages).toEqual([]);
    expect(loadSettings().subtitleLanguage).toBeNull();
  });

  it("subtitleLanguage follows the list's first entry", async () => {
    const { loadSettings, updateSettings } = await import("./settings");
    updateSettings({ subtitleLanguages: ["de", "en"] });
    expect(loadSettings().subtitleLanguage).toBe("de");
    updateSettings({ subtitleLanguages: [] });
    expect(loadSettings().subtitleLanguage).toBeNull();
  });

  it("stamps settings when a personal value changes, imdb when the link does, nothing for the house's", async () => {
    const { updateSettings } = await import("./settings");
    const { changedAt } = await import("./personChanges");
    updateSettings({ makeRoom: false, libraryUpdateMinutes: 30 });
    expect(changedAt()).toEqual({});
    updateSettings({ autoPlayNextEpisode: true });
    expect(changedAt()).toEqual({});
    updateSettings({ autoPlayNextEpisode: false });
    expect(changedAt().settings).toBeTypeOf("number");
    expect(changedAt().imdb).toBeUndefined();
    updateSettings({ imdbWatchlist: "https://www.imdb.com/user/ur1/watchlist" });
    expect(changedAt().imdb).toBeTypeOf("number");
  });

  it("replaceSettings sets them without a stamp and tells listeners", async () => {
    const { defaultSettings, loadSettings, replaceSettings } = await import("./settings");
    const { changedAt } = await import("./personChanges");
    replaceSettings({ ...defaultSettings, audioLanguage: "fr", subtitleLanguages: ["en"], imdbWatchlist: "x" });
    expect(loadSettings()).toMatchObject({ audioLanguage: "fr", subtitleLanguages: ["en"], subtitleLanguage: "en", imdbWatchlist: "x" });
    expect(changedAt()).toEqual({});
    expect(JSON.parse(localStorage.getItem("pc.settings.v1")!).audioLanguage).toBe("fr");
  });

  it("cleans and moves the subtitle language list", async () => {
    storage();
    const { cleanLanguages, moveLanguage } = await import("./settings");
    expect(cleanLanguages([" en", "", "fr", "en"])).toEqual(["en", "fr"]);
    expect(moveLanguage(["en", "fr", "de"], 2, -1)).toEqual(["en", "de", "fr"]);
    expect(moveLanguage(["en", "fr"], 0, -1)).toEqual(["en", "fr"]);
  });
});
