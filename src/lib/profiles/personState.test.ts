import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultSettings, type AppSettings } from "../settings";
import { memoryLocalStorage } from "../testStorage";
import { savedTitles } from "./logs";
import { applied, capture, fromChoiceRecord, hasOwnHistory, personalFrom, pickSubtitleLanguage, toChoiceRecord, withPersonal, type PersonState } from "./personState";
import { decodeProfile, defaultPersonalSettings, sameContent, type Profile, type WatchProgressRecord } from "./profileFile";

const files = import.meta.glob<string>("./fixtures/*.json", { query: "?raw", import: "default", eager: true });
const fixture = (name: string): Profile => decodeProfile(files[`./fixtures/${name}`]!.trim());
const t0 = 1_800_000_000_000;
const main = () => fixture("main-defaults.json");
const sara = () => fixture("sara.json");
const kid = () => fixture("kid.json");

function state(extra: Partial<PersonState> = {}): PersonState {
  return {
    watch: { positions: {}, hiddenCards: {}, log: [], seen: {} }, settings: defaultSettings, changedAt: {}, myList: [],
    recentSearches: [], subtitleChoices: {}, ratings: {}, longGone: new Set(), ...extra,
  };
}
const position = (source: WatchProgressRecord["source"], at: number, extra: Partial<WatchProgressRecord> = {}): WatchProgressRecord =>
  ({ seconds: 600, at, source, watchedAt: at, pending: false, ...extra });
const watch = (positions: Record<string, WatchProgressRecord>, hiddenCards: Record<string, number> = {}) => ({ positions, hiddenCards, log: [], seen: {} });
/** What this browser holds right after `profile` was applied. */
function stateOf(profile: Profile, settings: AppSettings = defaultSettings): PersonState {
  const a = applied(profile, settings);
  return state({ watch: a.watch, settings: a.settings, myList: a.myList, recentSearches: a.recentSearches, subtitleChoices: a.subtitleChoices, ratings: a.ratings });
}

describe("personal settings", () => {
  it("puts this browser's values over the profile's, keeping what the web doesn't use", () => {
    const base = { ...defaultPersonalSettings, episodeAlertHour: 20, extra: { x: 1 } };
    const out = personalFrom({ ...defaultSettings, audioLanguage: "fr" }, base);
    expect(out.audioLanguage).toBe("fr");
    expect(out.episodeAlertHour).toBe(20);
    expect(out.extra).toEqual({ x: 1 });
  });

  it("leaves out what has no value", () => {
    const out = personalFrom({ ...defaultSettings, smartGet: { resolution: null, maxSizeGB: 10 }, defaultResolution: null }, { ...defaultPersonalSettings, defaultResolution: 720, audioLanguage: "de" });
    expect(out.smartGet).toEqual({ maxSizeGB: 10 });
    expect("defaultResolution" in out).toBe(false);
    expect("audioLanguage" in out).toBe(false);
  });

  it("takes every personal value the web has", () => {
    const settings: AppSettings = {
      ...defaultSettings, subtitleLanguages: ["fa", "en"], subtitleLanguage: "fa", autoPlayNextEpisode: false, autoPlayCountdown: false,
      defaultResolution: 2160, oneTapGet: false, smartGet: { resolution: 720, maxSizeGB: null },
      subtitleStyle: { size: "large", background: "solid", color: "yellow", typeface: "serif" },
    };
    expect(personalFrom(settings, defaultPersonalSettings)).toEqual({
      ...defaultPersonalSettings, subtitleLanguages: ["fa", "en"], autoPlayNextEpisode: false, autoPlayCountdown: false,
      defaultResolution: 2160, oneTapGet: false, smartGet: { resolution: 720 }, subtitleStyle: settings.subtitleStyle,
    });
  });

  it("skipIntros from the profile applies to the browser", () => {
    const profile = { ...sara(), settings: { ...sara().settings, skipIntros: true } };
    expect(applied(profile, defaultSettings).settings.skipIntros).toBe(true);
    expect(withPersonal(defaultSettings, profile.settings, null).skipIntros).toBe(true);
  });

  it("askForRating round-trips through the profile", () => {
    const profile = { ...sara(), settings: { ...sara().settings, askForRating: false } };
    expect(applied(profile, defaultSettings).settings.askForRating).toBe(false);
    const out = capture(state({ settings: { ...defaultSettings, askForRating: false }, changedAt: { settings: sara().settingsAt + 5000 } }), sara(), sara().settingsAt + 60_000);
    expect(out.settings.askForRating).toBe(false);
  });

  it("ratings: the newer entry wins either way, and applying gives the profile's", () => {
    const into = { ...sara(), ratings: { "m:949": { value: 6, at: 10 } } };
    expect(capture(state({ ratings: { "m:949": { value: 8, at: 5 } } }), into, t0).ratings).toEqual({ "m:949": { value: 6, at: 10 } });
    expect(capture(state({ ratings: { "m:949": { value: 8, at: 5 } } }), { ...sara(), ratings: {} }, t0).ratings).toEqual({ "m:949": { value: 8, at: 5 } });
    expect(applied(into, defaultSettings).ratings).toEqual(into.ratings);
  });

  it("turning skipIntros on here is written into the profile", () => {
    const profile = main();
    const out = capture(state({ settings: { ...defaultSettings, skipIntros: true }, changedAt: { settings: profile.settingsAt + 5000 } }), profile, profile.settingsAt + 60_000);
    expect(out.settings.skipIntros).toBe(true);
  });

  it("withPersonal sets the profile's values and link, leaving the house's settings", () => {
    const house: AppSettings = { ...defaultSettings, makeRoom: false, openSubtitlesKey: "key", audioLanguage: "it", imdbWatchlist: "old" };
    const out = withPersonal(house, { ...defaultPersonalSettings, subtitleLanguages: ["fr", "en"], smartGet: { maxSizeGB: 5 } }, null);
    expect(out).toEqual({ ...house, audioLanguage: null, subtitleLanguages: ["fr", "en"], subtitleLanguage: "fr", smartGet: { resolution: null, maxSizeGB: 5 }, defaultResolution: null, imdbWatchlist: null });
  });
});

describe("pickSubtitleLanguage", () => {
  it("moves the pick to the front and keeps the others", () => {
    expect(pickSubtitleLanguage(["fr", "en"], "en")).toEqual(["en", "fr"]);
    expect(pickSubtitleLanguage(["fr"], "de")).toEqual(["de", "fr"]);
  });
  it("off empties the list", () => {
    expect(pickSubtitleLanguage(["fr", "en"], null)).toEqual([]);
  });
});

describe("subtitle picks in the file", () => {
  it("off", () => {
    expect(toChoiceRecord({ source: "off" })).toEqual({ subtitleFileID: 0, language: "", release: "", offset: 0, isOff: true });
    expect(fromChoiceRecord(toChoiceRecord({ source: "off" }))).toEqual({ source: "off" });
  });
  it("put.io's track", () => {
    const choice = { source: "putio", key: "k1", label: "English", language: "en", offset: -1.5 } as const;
    expect(toChoiceRecord(choice)).toEqual({ subtitleFileID: 0, putioKey: "k1", language: "en", release: "English", offset: -1.5, isOff: false });
    expect(fromChoiceRecord(toChoiceRecord(choice))).toEqual(choice);
  });
  it("OpenSubtitles", () => {
    const choice = { source: "opensubtitles", fileID: 77, label: "Heat.1995.srt", language: "fr", offset: 2 } as const;
    expect(toChoiceRecord(choice)).toEqual({ subtitleFileID: 77, language: "fr", release: "Heat.1995.srt", offset: 2, isOff: false });
    expect(fromChoiceRecord(toChoiceRecord(choice))).toEqual(choice);
  });
  it("a record with neither a key nor a file is dropped", () => {
    expect(fromChoiceRecord({ subtitleFileID: 0, language: "en", release: "x", offset: 0, isOff: false })).toBeUndefined();
  });
});

describe("capture", () => {
  it("leaves put.io's positions out of main, and keeps those played here", () => {
    const out = capture(state({ watch: watch({ 1: position("putio", t0 + 1000), 2: position("device", t0 + 2000) }) }), main(), t0 + 60_000);
    expect(Object.keys(out.watch.positions)).toEqual(["2"]);
    expect(out.watch.positions["2"]).toMatchObject({ seconds: 600, at: t0 + 2000 });
    expect(out.updatedAt).toBe(t0 + 60_000);
  });

  it("keeps put.io's positions for another profile", () => {
    const out = capture(state({ watch: watch({ 5: position("putio", t0 + 1000), 6: position("device", t0 + 2000) }) }), sara(), t0 + 600_000);
    expect(Object.keys(out.watch.positions).sort()).toEqual(["100", "42", "5", "6"]);
  });

  it("a position that says the same keeps the profile's record", () => {
    const profile = capture(state({ watch: watch({ 2: position("device", t0 + 2000) }) }), main(), t0 + 60_000);
    const again = capture(state({ watch: watch({ 2: position("device", t0 + 9000, { watchedAt: t0 + 2000 }) }) }), profile, t0 + 120_000);
    expect(again.watch.positions["2"]!.at).toBe(t0 + 2000);
    expect(again.updatedAt).toBe(profile.updatedAt);
  });

  it("takes a setting changed here after the profile's", () => {
    const out = capture(state({ settings: { ...defaultSettings, audioLanguage: "fr" }, changedAt: { settings: t0 + 5000 } }), main(), t0 + 60_000);
    expect(out.settings.audioLanguage).toBe("fr");
    expect(out.settingsAt).toBe(t0 + 5000);
  });

  it("keeps the profile's settings when they changed after this browser's", () => {
    const newer = { ...main(), settings: { ...defaultPersonalSettings, audioLanguage: "de" }, settingsAt: t0 + 9000 };
    const out = capture(state({ settings: { ...defaultSettings, audioLanguage: "fr" }, changedAt: { settings: t0 + 5000 } }), newer, t0 + 60_000);
    expect(out.settings.audioLanguage).toBe("de");
    expect(out.settingsAt).toBe(t0 + 9000);
  });

  it("a change back to the profile's values isn't a change", () => {
    const out = capture(state({ changedAt: { settings: t0 + 5000 } }), main(), t0 + 60_000);
    expect(out.settingsAt).toBe(t0);
    expect(sameContent(out, main())).toBe(true);
  });

  it("a removal from My List here after the profile's save takes the title out", () => {
    const heat = sara().myList[0]!.title;
    const out = capture(state({ myList: [{ title: heat, at: t0 + 600_000, removed: true }] }), sara(), t0 + 700_000);
    expect(savedTitles(out.myList)).toEqual([]);
  });

  it("an older My List log here doesn't undo the profile's save", () => {
    const heat = sara().myList[0]!.title;
    const out = capture(state({ myList: [{ title: heat, at: t0, removed: true }] }), sara(), t0 + 700_000);
    expect(savedTitles(out.myList).map((t) => t.title)).toEqual(["Heat"]);
  });

  it("nothing new changes nothing, not even updatedAt", () => {
    const empty = capture(state(), main(), t0 + 60_000);
    expect(sameContent(empty, main())).toBe(true);
    expect(empty.updatedAt).toBe(t0);
    const held = stateOf(sara());
    const first = capture(held, sara(), t0 + 600_000);
    const second = capture(held, first, t0 + 900_000);
    expect(sameContent(second, first)).toBe(true);
    expect(second.updatedAt).toBe(first.updatedAt);
  });

  it("recent searches: this browser's when searched after the profile's last change", () => {
    const searched = capture(state({ recentSearches: ["alien"], changedAt: { searches: t0 + 200_000 } }), sara(), t0 + 300_000);
    expect(searched.recentSearches).toEqual(["alien"]);
    const older = capture(state({ recentSearches: ["alien"], changedAt: { searches: t0 + 60_000 } }), sara(), t0 + 300_000);
    expect(older.recentSearches).toEqual(["heat", "dune"]);
    const never = capture(state({ recentSearches: ["alien"] }), sara(), t0 + 300_000);
    expect(never.recentSearches).toEqual(["heat", "dune"]);
  });

  it("subtitle picks: the profile's with this browser's over them", () => {
    const out = capture(state({ subtitleChoices: { 42: toChoiceRecord({ source: "off" }), 7: toChoiceRecord({ source: "off" }) } }), sara(), t0 + 300_000);
    expect(out.subtitleChoices).toEqual({ 42: toChoiceRecord({ source: "off" }), 7: toChoiceRecord({ source: "off" }) });
    const kept = capture(state(), sara(), t0 + 300_000);
    expect(kept.subtitleChoices).toEqual(sara().subtitleChoices);
  });

  it("the IMDb link: this browser's when changed after the profile's", () => {
    const link = "https://www.imdb.com/user/ur9/watchlist";
    const set = capture(state({ settings: { ...defaultSettings, imdbWatchlist: link }, changedAt: { imdb: t0 + 30_000 } }), sara(), t0 + 300_000);
    expect(set.imdbLink).toBe(link);
    expect(set.imdbLinkAt).toBe(t0 + 30_000);
    const removed = capture(state({ changedAt: { imdb: t0 + 30_000 } }), sara(), t0 + 300_000);
    expect(removed.imdbLink).toBeUndefined();
    const older = capture(state({ settings: { ...defaultSettings, imdbWatchlist: link }, changedAt: { imdb: t0 + 10_000 } }), sara(), t0 + 300_000);
    expect(older.imdbLink).toBe("https://www.imdb.com/user/ur1234567/watchlist");
  });

  it("files gone long ago leave, unless put.io wasn't sent the position yet", () => {
    const here = watch({ 5: position("device", t0 + 1000), 6: position("device", t0 + 2000, { pending: true }) }, { 5: 2, 8: 1 });
    const out = capture(state({ watch: here, longGone: new Set([5, 6, 100]) }), sara(), t0 + 600_000);
    expect(Object.keys(out.watch.positions).sort()).toEqual(["42", "6"]);
    expect(out.watch.hiddenCards).toEqual({ 7: 3, 8: 1 });
  });

  it("merges the watch log and seen marks, and leaves ratings, followed, Kids and the PIN alone", () => {
    const play = { fileID: 9, seconds: 100, at: t0 + 500_000, device: "Web" };
    const profile = { ...kid(), ratings: { "m:1": { value: 7, at: t0 } } };
    const out = capture(state({ watch: { positions: {}, hiddenCards: {}, log: [play], seen: { "m:2": { watched: true, at: t0 + 400_000 } } } }), profile, t0 + 600_000);
    expect(out.watch.log).toEqual([play]);
    expect(out.seen).toEqual({ "m:2": { watched: true, at: t0 + 400_000 } });
    expect(out.ratings).toEqual(profile.ratings);
    expect(out.kids).toEqual(kid().kids);
  });

  it("carries a Seen it mark (t:) like any other", () => {
    const out = capture(state({ watch: { positions: {}, hiddenCards: {}, log: [], seen: { "t:12": { watched: true, at: t0 } } } }), sara(), t0 + 1000);
    expect(out.seen["t:12"]).toEqual({ watched: true, at: t0 });
    expect(out.seen["m:949"]).toEqual(sara().seen["m:949"]);
  });
});

describe("applied", () => {
  it("a Kids profile has no IMDb link", () => {
    expect(applied({ ...kid(), imdbLink: "https://www.imdb.com/user/ur2/watchlist" }, { ...defaultSettings, imdbWatchlist: "x" }).settings.imdbWatchlist).toBeNull();
  });

  it("another profile: its settings, link, lists and picks; put.io isn't followed", () => {
    const a = applied(sara(), { ...defaultSettings, makeRoom: false });
    expect(a.settings).toMatchObject({ subtitleLanguages: ["fr", "en"], subtitleLanguage: "fr", makeRoom: false, imdbWatchlist: "https://www.imdb.com/user/ur1234567/watchlist", smartGet: { resolution: null, maxSizeGB: 10 } });
    expect(a.followsShared).toBe(false);
    expect(a.myList).toEqual(sara().myList);
    expect(a.recentSearches).toEqual(["heat", "dune"]);
    expect(a.subtitleChoices).toEqual(sara().subtitleChoices);
    expect(a.watch).toEqual({ ...sara().watch, seen: sara().seen });
  });

  it("main follows put.io", () => {
    expect(applied(main(), defaultSettings).followsShared).toBe(true);
  });
});

describe("hasOwnHistory", () => {
  it("nothing, or only put.io's positions, isn't history", () => {
    expect(hasOwnHistory(state())).toBe(false);
    expect(hasOwnHistory(state({ watch: watch({ 1: position("putio", t0) }) }))).toBe(false);
    expect(hasOwnHistory(state({ myList: [{ title: { tmdbID: 1, kind: "movie", title: "X" }, at: t0, removed: true }] }))).toBe(false);
  });

  it("put.io's finished positions and the seen marks built from them aren't this browser's history (native)", () => {
    const finished = watch({ 1: position("putio", t0, { finishedAt: t0 }), 2: position("putio", t0, { seconds: 0, finishedAt: t0 }) });
    expect(hasOwnHistory(state({ watch: { ...finished, seen: { "m:1": { watched: true, at: t0 }, "e:2:1:1": { watched: true, at: t0 } } } }))).toBe(false);
    expect(hasOwnHistory(state({ watch: { ...watch({}), seen: { "m:1": { watched: true, at: t0 } } } }))).toBe(false);
  });

  it("recent searches alone aren't history (native)", () => {
    expect(hasOwnHistory(state({ recentSearches: ["heat"] }))).toBe(false);
  });

  it("a watched mark with no position (kept from before positions carried marks, maybe put.io's) isn't", () => {
    const marked = watch({ 1: position("device", t0, { seconds: 0, finishedAt: t0 }) });
    expect(hasOwnHistory(state({ watch: marked, marksOnly: new Set([1]) }))).toBe(false);
    expect(hasOwnHistory(state({ watch: marked }))).toBe(true);
  });

  it("positions played here or elsewhere, plays and My List saves are", () => {
    expect(hasOwnHistory(state({ watch: watch({ 1: position("device", t0) }) }))).toBe(true);
    expect(hasOwnHistory(state({ watch: watch({ 1: position("otherDevice", t0) }) }))).toBe(true);
    expect(hasOwnHistory(state({ watch: { ...watch({}), log: [{ fileID: 1, seconds: 5, at: t0 }] } }))).toBe(true);
    expect(hasOwnHistory(state({ myList: [{ title: { tmdbID: 1, kind: "movie", title: "X" }, at: t0, removed: false }] }))).toBe(true);
  });
});

describe("browserPerson", () => {
  beforeEach(() => { vi.resetModules(); memoryLocalStorage(); });

  async function modules() {
    const person = await import("./personState");
    const settings = await import("../settings");
    const { library } = await import("../library");
    const { myListItems } = await import("../myList");
    const { recentSearches } = await import("../recentSearches");
    const { allChoices } = await import("../../components/player/subtitles");
    const { changedAt, stampChange } = await import("../personChanges");
    return { ...person, ...settings, library, myListItems, recentSearches, allChoices, changedAt, stampChange };
  }

  it("write puts a profile in the browser, and read gives it back", async () => {
    const m = await modules();
    m.stampChange("settings", 5);
    m.updateSettings({ makeRoom: false });
    m.browserPerson.write(m.applied(sara(), m.loadSettings()), sara());
    expect(m.changedAt()).toEqual({});
    expect(m.library.followsSharedWatchState).toBe(false);
    expect(m.loadSettings()).toMatchObject({ subtitleLanguages: ["fr", "en"], makeRoom: false, imdbWatchlist: "https://www.imdb.com/user/ur1234567/watchlist" });
    expect(m.myListItems().map((i) => i.title)).toEqual(["Heat"]);
    expect(m.recentSearches()).toEqual(["heat", "dune"]);
    expect(m.allChoices()).toEqual({ 42: { source: "putio", key: "k1", label: "English", language: "en", offset: -1.5 } });
    const read = m.browserPerson.read();
    expect(read.myList).toEqual(sara().myList);
    expect(read.subtitleChoices).toEqual(sara().subtitleChoices);
    expect(Object.keys(read.watch.positions).sort()).toEqual(["100", "42"]);
    expect(read.watch.hiddenCards).toEqual({ 7: 3 });
    expect(read.watch.seen).toMatchObject(sara().seen);
    expect(m.hasOwnHistory(read)).toBe(true);
    const captured = m.capture(read, sara(), t0 + 600_000);
    expect(capture(stateOf(sara()), sara(), t0 + 600_000)).toEqual(captured);
  });

  it("read tells marks without a position; holdShared holds put.io's positions", async () => {
    localStorage.setItem("pc.watched.v1", JSON.stringify({ 5: t0 }));
    const m = await modules();
    const read = m.browserPerson.read();
    expect([...(read.marksOnly ?? [])]).toEqual([5]);
    expect(m.hasOwnHistory(read)).toBe(false);
    m.browserPerson.holdShared(true);
    expect(m.library.followsSharedWatchState).toBe(false);
    m.browserPerson.holdShared(false);
    expect(m.library.followsSharedWatchState).toBe(true);
  });

  it("clear empties the person", async () => {
    const m = await modules();
    m.updateSettings({ makeRoom: false, openSubtitlesKey: "key" });
    m.browserPerson.write(m.applied(sara(), m.loadSettings()), sara());
    m.stampChange("searches", 5);
    m.browserPerson.clear();
    // The person's settings and IMDb link go back to the defaults; the house's and this browser's stay.
    expect(m.loadSettings()).toMatchObject({
      subtitleLanguages: [], subtitleLanguage: null, audioLanguage: null, imdbWatchlist: null, subtitleStyle: m.defaultSettings.subtitleStyle,
      makeRoom: false, openSubtitlesKey: "key",
    });
    const read = m.browserPerson.read();
    expect(read.myList).toEqual([]);
    expect(read.recentSearches).toEqual([]);
    expect(read.subtitleChoices).toEqual({});
    expect(read.changedAt).toEqual({});
    expect(read.watch).toEqual({ positions: {}, hiddenCards: {}, log: [], seen: {} });
    expect(m.library.followsSharedWatchState).toBe(true);
    expect(m.hasOwnHistory(read)).toBe(false);
  });

  /** A Kids profile in use with a position on a media-server file (-10) and on a put.io file (42), and the library's
   * entry for the server file. */
  async function kidsWatching() {
    const m = await modules();
    const kids = { ...kid(), watch: { positions: { "-10": position("device", t0, { seconds: 300 }), 42: position("device", t0) }, hiddenCards: { "-10": 1 }, log: [] } };
    m.browserPerson.write(m.applied(kids, m.loadSettings()), kids);
    const s = await m.library.sources();
    await s.applySource("jf:s1", { items: [{ entry: { id: -10, name: "a.mkv", startFrom: 0, source: { kind: "jellyfin", serverID: "s1", itemID: "a", fileKey: "-20480" } } }], complete: true },
      { search: async () => [], details: async () => undefined }, t0);
    return m;
  }

  it("sign-out from another profile: the media servers' watch state becomes main's copy's, never the leaving profile's", async () => {
    const m = await kidsWatching();
    const mainCopy = { ...main(), watch: { positions: { "-11": position("device", t0, { seconds: 120 }), 7: position("device", t0) }, hiddenCards: { "-12": 2, 8: 2 }, log: [] },
      subtitleChoices: { "-11": { subtitleFileID: 9, language: "en", release: "English", offset: 0, isOff: false }, 7: { subtitleFileID: 0, putioKey: "k", language: "en", release: "English", offset: 0, isOff: false } } } as Profile;
    m.browserPerson.clear(mainCopy);
    const read = m.browserPerson.read();
    expect(Object.keys(read.watch.positions)).toEqual(["-11"]);
    expect(read.watch.positions["-11"]).toMatchObject({ seconds: 120 });
    expect(read.watch.hiddenCards).toEqual({ "-12": 2 });
    expect(Object.keys(read.subtitleChoices)).toEqual(["-11"]);
    // The server's entries stay in the library.
    expect(m.library.entries.map((e) => e.id)).toEqual([-10]);
    expect(m.library.followsSharedWatchState).toBe(true);
  });

  it("the launch reset of another account's profile: the defaults, nothing of its media servers' watch state", async () => {
    const m = await kidsWatching();
    m.browserPerson.clear("none");
    const read = m.browserPerson.read();
    expect(read.watch.positions).toEqual({});
    expect(read.watch.hiddenCards).toEqual({});
    expect(m.library.entries.map((e) => e.id)).toEqual([-10]);
  });

  it("sign-out as main: main's media-server watch state stays, put.io's goes", async () => {
    const m = await modules();
    const mainNow = { ...main(), watch: { positions: { "-10": position("device", t0, { seconds: 300 }), 42: position("device", t0) }, hiddenCards: {}, log: [] } };
    m.browserPerson.write(m.applied(mainNow, m.loadSettings()), mainNow);
    m.browserPerson.clear("current");
    expect(Object.keys(m.browserPerson.read().watch.positions)).toEqual(["-10"]);
  });
});
