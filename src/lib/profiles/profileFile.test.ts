import { beforeEach, describe, expect, it } from "vitest";
import {
  asSaved, clearedPin, decodeProfile, defaultPersonalSettings, encodeProfile, hasKidsPin, iconNamed, isClearedPin, isKidsProfile,
  kidsAge, kidsAgeOf, mergeProfiles, newestPin, newProfile, PROFILE_ICONS, PROFILE_MAX_BYTES, PROFILE_VERSION, ProfileFileError,
  sameContent, type Profile,
} from "./profileFile";
import { fileDate } from "./profileJSON";
import { resetSourceKeys } from "../mediaServers/sourceKeys";
import { sourceEntryID } from "../mediaServers/sourceID";
import { memoryLocalStorage } from "../testStorage";

const files = import.meta.glob<string>("./fixtures/*.json", { query: "?raw", import: "default", eager: true });
const fixture = (name: string): string => {
  const text = files[`./fixtures/${name}`];
  if (text === undefined) throw new Error(`No fixture ${name}`);
  return text.trim();
};
const t0 = 1_800_000_000_000;
const raw = (name: string) => JSON.parse(fixture(name)) as Record<string, any>;
const decodeObject = (o: unknown) => decodeProfile(JSON.stringify(o));

// Every test starts with empty storage and no media-server ids learned.
beforeEach(() => {
  memoryLocalStorage();
  resetSourceKeys();
});

describe("native files", () => {
  for (const name of ["main-defaults.json", "sara.json", "kid.json", "main-pin.json", "main-pin-cleared.json", "sara-seen-show.json"]) {
    it(`${name} reads and writes back byte for byte`, () => {
      expect(encodeProfile(decodeProfile(fixture(name)))).toBe(fixture(name));
    });
  }
  it("a new main profile with the defaults is native's file", () => {
    const p = newProfile({ id: "0b5f8a52-3c1e-4d7a-9f00-2a6c1b7e9d10", name: "amir", icon: "popcorn", isMain: true, settings: defaultPersonalSettings, now: t0 });
    expect(encodeProfile(p)).toBe(fixture("main-defaults.json"));
  });
  it("keeps unknown fields and settings", () => {
    const text = encodeProfile(decodeProfile(fixture("sara-unknown.json")));
    expect(JSON.parse(text)).toEqual(JSON.parse(fixture("sara-unknown.json")));
    // Keys are in text order, not number order.
    expect(text).toContain('"positions":{"100":');
    const p = decodeProfile(fixture("sara-unknown.json"));
    expect(p.extra).toEqual({ futureThing: { a: 1 } });
    expect(p.settings.extra).toEqual({ futureSetting: true });
  });
  it("native's unknown-fields file and sara's differ only by the unknown parts", () => {
    const a = decodeProfile(fixture("sara-unknown.json"));
    expect(encodeProfile({ ...a, extra: undefined, settings: { ...a.settings, extra: undefined } })).toBe(fixture("sara.json"));
  });
  it("reads sara's parts", () => {
    const p = decodeProfile(fixture("sara.json"));
    expect(p.watch.positions["42"]).toEqual({ seconds: 600, at: t0 + 250, source: "device", watchedAt: t0 + 250, pending: true });
    expect(p.watch.positions["100"]).toEqual({ seconds: 0, at: t0 + 60_000, source: "putio", watchedAt: t0 + 60_000, pending: false, finishedAt: t0 + 60_000 });
    expect(p.watch.hiddenCards).toEqual({ "7": 3 });
    expect(p.watch.log[0]).toEqual({ fileID: 42, name: "Heat.1995.1080p.mkv", tmdbID: 949, kind: "movie", title: "Heat", posterPath: "/heat.jpg", seconds: 600, duration: 10200, at: t0 + 250, device: "iPhone", watched: false });
    expect(p.seen["e:1396:1:2"]).toEqual({ watched: false, at: t0 + 130_000 });
    expect(p.seen["m:949"]).toEqual({ watched: true, at: t0 + 120_000 });
    expect(p.settings.subtitleLanguages).toEqual(["fr", "en"]);
    expect(p.settings.smartGet).toEqual({ maxSizeGB: 10 });
    expect(p.picture).toEqual({ icon: "star", photoAt: t0 + 5000 });
    expect(p.myList).toEqual([{ at: t0 + 10_000, removed: false, title: { kind: "movie", posterPath: "/heat.jpg", title: "Heat", tmdbID: 949, year: 1995 } }]);
    expect(p.subtitleChoices["42"]).toEqual({ isOff: false, language: "en", offset: -1.5, putioKey: "k1", release: "English", subtitleFileID: 0 });
    expect(p.imdbLink).toBe("https://www.imdb.com/user/ur1234567/watchlist");
    expect(p.recentSearches).toEqual(["heat", "dune"]);
    expect(p.version).toBe(1);
    expect(p.extra).toBeUndefined();
  });
  it("keeps the log's Mark as Unwatched note (native's `unwatched`) through a save and a merge", () => {
    const text = fixture("sara.json").replace('"watched":false', '"unwatched":true');
    const p = decodeProfile(text);
    expect(p.watch.log[0]?.unwatched).toBe(true);
    expect("watched" in p.watch.log[0]!).toBe(false);
    expect(encodeProfile(p)).toBe(text);
    expect(mergeProfiles(decodeProfile(fixture("sara.json")), { ...p, watch: { ...p.watch, log: [{ ...p.watch.log[0]!, at: t0 + 500 }] } }, t0).watch.log)
      .toEqual([{ ...p.watch.log[0]!, at: t0 + 500 }]);
  });
  it("the constants", () => {
    expect(PROFILE_VERSION).toBe(1);
    expect(PROFILE_MAX_BYTES).toBe(5_000_000);
    expect(PROFILE_ICONS).toHaveLength(12);
  });
  it("main-media-servers.json reads and writes back byte for byte", () => {
    expect(encodeProfile(decodeProfile(fixture("main-media-servers.json")))).toBe(fixture("main-media-servers.json"));
  });
  it("native's media-server ids read as web ids", () => {
    const p = decodeProfile(fixture("main-media-servers.json"));
    expect(Object.keys(p.watch.positions).sort()).toEqual(["-1832461007999074", "-2552282430120206", "100"]);
    expect(p.watch.positions["-1832461007999074"]?.seconds).toBe(615);
    expect(p.watch.positions["-2552282430120206"]?.finishedAt).toBe(Date.parse("2027-01-16T21:00:00.000Z"));
    expect(p.watch.hiddenCards["-1832461007999074"]).toBe(1800000000);
    expect(p.subtitleChoices["-1832461007999074"]?.language).toBe("en");
    expect(p.watch.log.map((e) => e.fileID)).toEqual([-1832461007999074, -2552282430120206]);
  });
  it("a web id the browser never learned is written as itself", () => {
    // Reads back as a native id (−42 >> 11 = −1). Only a fallback: every web id is learned when its entry is made
    // (sourceEntryID) or read from a file.
    const p = decodeProfile(fixture("main-defaults.json"));
    p.watch.hiddenCards["-42"] = 1;
    expect(encodeProfile(p)).toContain('"hiddenCards":{"-42":1}');
  });
  // jf:server-1:item-436: native −852466026382952 (inside the safe-integer range), web −416243176945.
  const safeRangeFile = () => fixture("main-media-servers.json").replaceAll("-5227074416886181674", "-852466026382952");
  it("a native id in the safe range reads as its web id", () => {
    const p = decodeProfile(safeRangeFile());
    expect(Object.keys(p.watch.positions).sort()).toEqual(["-1832461007999074", "-416243176945", "100"]);
    expect(p.watch.positions["-416243176945"]?.finishedAt).toBe(Date.parse("2027-01-16T21:00:00.000Z"));
    expect(p.watch.log.map((e) => e.fileID)).toEqual([-1832461007999074, -416243176945]);
  });
  it("a native id in the safe range writes back byte for byte", () => {
    expect(encodeProfile(decodeProfile(safeRangeFile()))).toBe(safeRangeFile());
  });
  it("the web's own state for a safe-range id survives a save", async () => {
    const { id, fileKey } = await sourceEntryID("jf:server-1:item-436");
    expect([id, fileKey]).toEqual([-416243176945, "-852466026382952"]);
    const p = decodeProfile(fixture("main-defaults.json"));
    p.watch.positions[String(id)] = { seconds: 42, at: t0, source: "device", pending: false };
    p.watch.hiddenCards[String(id)] = 7;
    p.subtitleChoices[String(id)] = { subtitleFileID: 0, language: "fr", release: "", offset: 0, isOff: false };
    p.watch.log.push({ fileID: id, seconds: 42, at: t0 });
    const text = encodeProfile(p);
    expect(text).toContain('"hiddenCards":{"-852466026382952":7}');
    expect(text).toContain('"fileID":-852466026382952');
    const saved = asSaved(p);
    expect(saved.watch.positions[String(id)]?.seconds).toBe(42);
    expect(saved.watch.hiddenCards[String(id)]).toBe(7);
    expect(saved.subtitleChoices[String(id)]?.language).toBe("fr");
    expect(saved.watch.log.map((e) => e.fileID)).toEqual([id]);
    expect(encodeProfile(saved)).toBe(text);
  });
  it("a big number in a field kept as read is still a number after a copy", () => {
    const text = fixture("main-defaults.json")
      .replace('"createdAt"', '"futureThing":{"n":12345678901234567890},"createdAt"')
      .replace('"settingsAt"', '"seen":{"tv:1":{"x":12345678901234567891}},"settingsAt"')
      .replace('"askForRating"', '"futureSetting":-9223372036854775807,"askForRating"');
    const copy = structuredClone(decodeProfile(text));
    const out = encodeProfile(copy);
    expect(out).toContain('"futureThing":{"n":12345678901234567000}');
    expect(out).toContain('"seen":{"tv:1":{"x":12345678901234567000}}');
    expect(out).toContain('"futureSetting":-9223372036854776000');
    expect(out).not.toContain("digits");
  });
});

describe("what a file may hold", () => {
  it("refuses what isn't a profile", () => {
    expect(() => decodeProfile("[]")).toThrow(ProfileFileError);
    expect(() => decodeProfile('{"id":"x"}')).toThrow(ProfileFileError);
    expect(() => decodeProfile("not json")).toThrow(ProfileFileError);
    expect(() => decodeProfile("null")).toThrow(ProfileFileError);
    for (const key of ["id", "name", "picture", "createdAt", "identityAt", "updatedAt", "settings", "settingsAt", "imdbLinkAt"]) {
      const o = raw("sara.json");
      delete o[key];
      expect(() => decodeObject(o), key).toThrow(ProfileFileError);
    }
    const noIcon = raw("sara.json");
    noIcon.picture = {};
    expect(() => decodeObject(noIcon)).toThrow(ProfileFileError);
    const badSettings = raw("sara.json");
    badSettings.settings = [];
    expect(() => decodeObject(badSettings)).toThrow(ProfileFileError);
  });
  it("version, isMain, watch, lists and searches have defaults", () => {
    const o = raw("sara.json");
    for (const key of ["version", "isMain", "watch", "myList", "followed", "recentSearches", "subtitleChoices"]) delete o[key];
    const p = decodeObject(o);
    expect(p.version).toBe(1);
    expect(p.isMain).toBe(false);
    expect(p.watch).toEqual({ positions: {}, hiddenCards: {}, log: [] });
    expect([p.myList, p.followed, p.recentSearches, p.subtitleChoices]).toEqual([[], [], [], {}]);
  });
  it("a malformed date, position, log entry or list change throws", () => {
    const edits: Array<(o: Record<string, any>) => void> = [
      (o) => { o.createdAt = "yesterday"; },
      (o) => { o.updatedAt = 5; },
      (o) => { o.watch.positions["42"].seconds = 1.5; },
      (o) => { o.watch.positions["42"].source = "cloud"; },
      (o) => { o.watch.positions["42"].pending = "yes"; },
      (o) => { delete o.watch.positions["42"].pending; },
      (o) => { o.watch.positions["42"].at = "nope"; },
      (o) => { delete o.watch.log[0].seconds; },
      (o) => { o.watch.log[0].kind = "game"; },
      (o) => { delete o.watch.log[0].fileID; },
      (o) => { o.watch.log[0].at = "x"; },
      (o) => { delete o.myList[0].removed; },
      (o) => { delete o.myList[0].title.tmdbID; },
      (o) => { o.myList[0].at = "x"; },
      (o) => { o.picture.photoAt = "x"; },
      (o) => { o.subtitleChoices["42"].offset = "x"; },
      (o) => { o.watch.hiddenCards["7"] = "x"; },
    ];
    for (const [i, edit] of edits.entries()) {
      const o = raw("sara.json");
      edit(o);
      expect(() => decodeObject(o), `edit ${i}`).toThrow(ProfileFileError);
    }
  });
  it("file-id keys that aren't integers are skipped", () => {
    const o = raw("sara.json");
    o.watch.positions.abc = o.watch.positions["42"];
    o.watch.hiddenCards["1.5"] = 3;
    o.subtitleChoices.x = o.subtitleChoices["42"];
    const p = decodeObject(o);
    expect(Object.keys(p.watch.positions).sort()).toEqual(["100", "42"]);
    expect(p.watch.hiddenCards).toEqual({ "7": 3 });
    expect(Object.keys(p.subtitleChoices)).toEqual(["42"]);
  });
  it("reads dates without fractions and offsets, and writes them back to the millisecond", () => {
    const o = raw("kid.json");
    o.createdAt = "2027-01-15T08:00:00Z";
    o.identityAt = "2027-01-15T10:00:00.250+02:00";
    const p = decodeObject(o);
    expect(p.createdAt).toBe(t0);
    expect(p.identityAt).toBe(t0 + 250);
    expect(JSON.parse(encodeProfile(p)).identityAt).toBe("2027-01-15T08:00:00.250Z");
  });
  it("keeps fractional-second positions", () => {
    const p = newProfile({ name: "Sara", icon: "star", isMain: false, settings: defaultPersonalSettings, now: t0 });
    p.watch.positions["1"] = { seconds: 5, at: t0 + 250, source: "device", pending: false };
    expect(decodeProfile(encodeProfile(p))).toEqual(p);
  });
  it("optional fields written as null read as absent", () => {
    const o = raw("sara.json");
    o.imdbLink = null;
    o.picture.photoAt = null;
    o.watch.log[0].name = null;
    const p = decodeObject(o);
    expect(p.imdbLink).toBeUndefined();
    expect(p.picture).toEqual({ icon: "star" });
    expect("name" in p.watch.log[0]!).toBe(false);
  });
});

describe("personal settings", () => {
  const settingsOf = (patch: Record<string, unknown>) => {
    const o = raw("kid.json");
    o.settings = { ...patch };
    return decodeObject(o).settings;
  };
  it("anything missing falls back to the defaults", () => {
    const s = settingsOf({ subtitleLanguage: "fr", unsupportedVideoPlayer: "vlc" });
    expect(s).toEqual({ ...defaultPersonalSettings, subtitleLanguages: ["fr"], extra: { unsupportedVideoPlayer: "vlc" } });
  });
  it("clamps the alert hour", () => {
    expect(settingsOf({ episodeAlertHour: 99 }).episodeAlertHour).toBe(23);
    expect(settingsOf({ episodeAlertHour: -4 }).episodeAlertHour).toBe(0);
  });
  it("each unknown subtitle style value falls back alone", () => {
    expect(settingsOf({ subtitleStyle: { size: "huge", color: "cyan", typeface: 5 } }).subtitleStyle).toEqual({
      size: "medium", background: "translucent", color: "cyan", typeface: "standard",
    });
    expect(settingsOf({ subtitleStyle: "big" }).subtitleStyle).toEqual(defaultPersonalSettings.subtitleStyle);
  });
  it("reads the subtitle languages as native does", () => {
    expect(settingsOf({ subtitleLanguage: "fr" }).subtitleLanguages).toEqual(["fr"]);
    expect(settingsOf({}).subtitleLanguages).toEqual([]);
    expect(settingsOf({ subtitleLanguage: "fr", subtitleLanguages: ["fr", "en"] }).subtitleLanguages).toEqual(["fr", "en"]);
    expect(settingsOf({ subtitleLanguage: "de", subtitleLanguages: ["fr", "en"] }).subtitleLanguages).toEqual(["de", "fr", "en"]);
    expect(settingsOf({ subtitleLanguage: "en", subtitleLanguages: ["fr", "en"] }).subtitleLanguages).toEqual(["en", "fr"]);
    expect(settingsOf({ subtitleLanguages: ["fr", "en"] }).subtitleLanguages).toEqual([]);
    expect(settingsOf({ subtitleLanguage: "fr", subtitleLanguages: [" fr ", "", "en", "en"] }).subtitleLanguages).toEqual(["fr", "en"]);
    expect(settingsOf({ subtitleLanguage: "fr", subtitleLanguages: "fr" }).subtitleLanguages).toEqual(["fr"]);
  });
  it("writes subtitleLanguage as the first language, and none when there is none", () => {
    const p = decodeProfile(fixture("sara.json"));
    expect(JSON.parse(encodeProfile({ ...p, settings: { ...p.settings, subtitleLanguages: ["de", "fr"] } })).settings.subtitleLanguage).toBe("de");
    expect("subtitleLanguage" in JSON.parse(encodeProfile({ ...p, settings: { ...p.settings, subtitleLanguages: [] } })).settings).toBe(false);
  });
  it("an unreadable smart get rule is the default; audio language and resolution round-trip", () => {
    expect(settingsOf({ smartGet: { resolution: "x" } }).smartGet).toEqual(defaultPersonalSettings.smartGet);
    const s = settingsOf({ smartGet: {}, audioLanguage: "fr", defaultResolution: 720 });
    expect(s.smartGet).toEqual({});
    expect([s.audioLanguage, s.defaultResolution]).toEqual(["fr", 720]);
    const p = decodeProfile(encodeProfile({ ...newProfile({ name: "A", icon: "tv", isMain: false, settings: defaultPersonalSettings, now: t0 }), settings: s }));
    expect(p.settings).toEqual(s);
  });
  it("later keys this build reads fall back when unreadable", () => {
    const s = settingsOf({ askForRating: "maybe", skipIntros: 3 });
    expect([s.askForRating, s.skipIntros]).toEqual([true, false]);
  });
  it("settings keys already written are never replaced by extra", () => {
    const p = decodeProfile(fixture("kid.json"));
    const text = encodeProfile({ ...p, settings: { ...p.settings, extra: { oneTapGet: "no", more: 1 } } });
    expect(JSON.parse(text).settings.oneTapGet).toBe(true);
    expect(JSON.parse(text).settings.more).toBe(1);
  });
  it("extra top-level keys never replace written ones", () => {
    const p = decodeProfile(fixture("kid.json"));
    const text = encodeProfile({ ...p, extra: { name: "Other", more: [1] } });
    expect(JSON.parse(text).name).toBe("Nika");
    expect(JSON.parse(text).more).toEqual([1]);
  });
});

describe("seen marks and ratings", () => {
  it("an unknown seen mark is kept unless this build has its own", () => {
    const o = raw("sara.json");
    o.seen["m:1"] = { rewatchedAt: 5 };
    o.seen["m:2"] = { watchedAt: "a newer kind of date" };
    const p = decodeObject(o);
    expect(p.seen["m:1"]).toBeUndefined();
    expect(JSON.parse(encodeProfile(p)).seen["m:1"]).toEqual({ rewatchedAt: 5 });
    expect(JSON.parse(encodeProfile(p)).seen["m:2"]).toEqual({ watchedAt: "a newer kind of date" });
    const mine = { ...p, seen: { ...p.seen, "m:1": { watched: true, at: t0 + 90_000 } } };
    expect(JSON.parse(encodeProfile(mine)).seen["m:1"]).toEqual({ watchedAt: fileDate(t0 + 90_000) });
  });
  it("a file with only unread marks still writes them", () => {
    const o = raw("kid.json");
    o.seen = { "m:1": { rewatchedAt: 5 } };
    expect(JSON.parse(encodeProfile(decodeObject(o))).seen).toEqual({ "m:1": { rewatchedAt: 5 } });
  });
  it("a seen that isn't an object reads as none", () => {
    const o = raw("kid.json");
    o.seen = [1];
    expect(decodeObject(o).seen).toEqual({});
  });
  it("ratings: a number or a clear, kept at the top level", () => {
    const o = raw("kid.json");
    o.ratings = {
      "m:603": { v: 8, at: "2027-01-15T08:00:00.000Z" }, "e:1:2:4": { v: null, at: "2027-01-15T08:00:00.250Z" },
      "m:1": { v: 7, at: t0 + 0.4 }, "m:2": { v: 11, at: "2027-01-15T08:00:00.000Z" }, "m:3": { at: "2027-01-15T08:00:00.000Z" },
      "m:4": { v: 5, at: "later" }, "m:5": { v: 7.5, at: "2027-01-15T08:00:00.000Z" },
    };
    const p = decodeObject(o);
    expect(p.ratings).toEqual({ "m:603": { value: 8, at: t0 }, "e:1:2:4": { value: null, at: t0 + 250 }, "m:1": { value: 7, at: t0 } });
    expect(Object.keys(p.unreadRatings!).sort()).toEqual(["m:2", "m:3", "m:4", "m:5"]);
    const written = JSON.parse(encodeProfile(p)).ratings;
    expect(written["e:1:2:4"]).toEqual({ at: "2027-01-15T08:00:00.250Z", v: null });
    expect(written["m:603"]).toEqual({ at: "2027-01-15T08:00:00.000Z", v: 8 });
    expect(written["m:2"]).toEqual(o.ratings["m:2"]);
    expect(encodeProfile(decodeProfile(encodeProfile(p)))).toBe(encodeProfile(p));
  });
  it("a profile without ratings or marks writes neither", () => {
    const written = JSON.parse(encodeProfile(decodeProfile(fixture("kid.json"))));
    expect("ratings" in written || "seen" in written).toBe(false);
  });
});

describe("kids and the PIN", () => {
  it("kids and the PIN", () => {
    const kid = decodeProfile(fixture("kid.json"));
    expect(isKidsProfile(kid)).toBe(true);
    expect(kidsAge(kid, new Date(2026, 5, 1).getTime())).toBe(8);
    expect(kidsAge(kid, new Date(2026, 4, 31).getTime())).toBe(7);
    expect(hasKidsPin(decodeProfile(fixture("main-pin.json")))).toBe(true);
    expect(hasKidsPin(decodeProfile(fixture("main-pin-cleared.json")))).toBe(false);
    expect(kidsAge(decodeProfile(fixture("sara.json")), t0)).toBeUndefined();
  });
  it("an unreadable kids entry is kept and counts as age 0", () => {
    const o = raw("kid.json");
    o.kids = { birthYear: "soon" };
    const p = decodeObject(o);
    expect(isKidsProfile(p)).toBe(true);
    expect(kidsAge(p, t0)).toBe(0);
    expect(JSON.parse(encodeProfile(p)).kids).toEqual({ birthYear: "soon" });
  });
  it("the birth month is 1 when missing or unreadable, and 1 to 12", () => {
    const month = (kids: unknown) => { const o = raw("kid.json"); o.kids = kids; return decodeObject(o).kids; };
    expect(month({ birthYear: 2018 })).toEqual({ birthYear: 2018, birthMonth: 1 });
    expect(month({ birthYear: 2018, birthMonth: "June" })).toEqual({ birthYear: 2018, birthMonth: 1 });
    expect(month({ birthYear: 2018, birthMonth: 15 })).toEqual({ birthYear: 2018, birthMonth: 12 });
    expect(month({ birthYear: 2018, birthMonth: 0 })).toEqual({ birthYear: 2018, birthMonth: 1 });
  });
  it("the main profile is never Kids: kids is dropped", () => {
    const o = raw("main-pin.json");
    o.kids = { birthYear: 2018, birthMonth: 6 };
    const p = decodeObject(o);
    expect(p.kids).toBeUndefined();
    expect(p.unreadKids).toBeUndefined();
    expect(isKidsProfile(p)).toBe(false);
    expect("kids" in JSON.parse(encodeProfile(p))).toBe(false);
  });
  it("an ordinary profile has no PIN: kidsPin is dropped", () => {
    const o = raw("kid.json");
    o.kidsPin = raw("main-pin.json").kidsPin;
    expect("kidsPin" in JSON.parse(encodeProfile(decodeObject(o)))).toBe(false);
  });
  it("an unreadable PIN is kept, and counts as set", () => {
    const o = raw("main-pin.json");
    o.kidsPin = { salt: "!!", hash: "x", at: "soon" };
    const p = decodeObject(o);
    expect(p.kidsPin).toBeUndefined();
    expect(hasKidsPin(p)).toBe(true);
    expect(JSON.parse(encodeProfile(p)).kidsPin).toEqual({ salt: "!!", hash: "x", at: "soon" });
    expect(hasKidsPin({ ...p, unreadKidsPin: undefined })).toBe(false);
  });
  it("a null kids or PIN is none", () => {
    const o = raw("main-pin.json");
    o.kidsPin = null;
    expect(decodeObject(o).unreadKidsPin).toBeUndefined();
  });
  it("kidsAgeOf counts whole years from the 1st of the birth month, never below 0", () => {
    const info = { birthYear: 2018, birthMonth: 6 };
    expect(kidsAgeOf(info, new Date(2018, 5, 1).getTime())).toBe(0);
    expect(kidsAgeOf(info, new Date(2019, 4, 31).getTime())).toBe(0);
    expect(kidsAgeOf(info, new Date(2019, 5, 1).getTime())).toBe(1);
    expect(kidsAgeOf(info, new Date(2010, 0, 1).getTime())).toBe(0);
  });
  it("PIN records: cleared, newest", () => {
    const set = { salt: "AAECAwQFBgcICQoLDA0ODw==", hash: "aS55LrsMVg+Dlele5It7ctBUzXJV2B2/FMilt+7ObRM=", at: 10 };
    expect(clearedPin(5)).toEqual({ salt: "", hash: "", at: 5 });
    expect(isClearedPin(clearedPin(5))).toBe(true);
    expect(isClearedPin(set)).toBe(false);
    expect(newestPin(undefined, undefined)).toBeUndefined();
    expect(newestPin(set, undefined)).toBe(set);
    expect(newestPin(undefined, set)).toBe(set);
    const later = { ...set, at: 11 };
    expect(newestPin(set, later)).toBe(later);
    expect(newestPin(later, set)).toBe(later);
    const tie = { ...set, hash: "" };
    expect(newestPin(set, tie)).toBe(set);
  });
});

describe("icons", () => {
  it("unknown names show as popcorn", () => {
    expect(iconNamed("dragon")).toBe("popcorn");
    expect(iconNamed("moon")).toBe("moon");
    expect(iconNamed("")).toBe("popcorn");
  });
});

describe("mergeProfiles", () => {
  const sara = () => decodeProfile(fixture("sara.json"));
  it("takes the newest of each part", () => {
    const base = sara();
    const a = { ...base, name: "Sara A", identityAt: base.identityAt + 10_000 };
    const b = { ...base, settings: { ...base.settings, audioLanguage: "fr" }, settingsAt: base.settingsAt + 20_000 };
    const m = mergeProfiles(a, b, t0 + 600_000);
    expect(m.name).toBe("Sara A");
    expect(m.settings.audioLanguage).toBe("fr");
    expect(Object.values(m.watch.positions).every((p) => p.source === "otherDevice" && !p.pending)).toBe(true);
  });
  it("positions: the newer per file, the later watch date, others added", () => {
    const base = newProfile({ name: "S", icon: "star", isMain: false, settings: defaultPersonalSettings, now: t0 });
    const a: Profile = { ...base, watch: { ...base.watch, positions: { "1": { seconds: 100, at: t0 + 50_000, source: "device", watchedAt: t0 + 5000, pending: false } } } };
    const b: Profile = {
      ...base,
      watch: { ...base.watch, positions: {
        "1": { seconds: 900, at: t0 + 5000, source: "device", watchedAt: t0 + 80_000, pending: true },
        "2": { seconds: 50, at: t0, source: "putio", pending: true },
      } },
    };
    for (const m of [mergeProfiles(a, b, t0), mergeProfiles(b, a, t0)]) {
      expect(m.watch.positions["1"]).toEqual({ seconds: 100, at: t0 + 50_000, source: "otherDevice", watchedAt: t0 + 80_000, pending: false });
      expect(m.watch.positions["2"]).toEqual({ seconds: 50, at: t0, source: "otherDevice", pending: false });
    }
  });
  it("hidden cards: of two marks of one card, the one of where the video is now", () => {
    const base = decodeProfile(fixture("sara.json"));
    const removedAt = (seconds: number, at: number, finishedAt?: number): Profile => ({
      ...base,
      watch: {
        ...base.watch, hiddenCards: { "1": finishedAt === undefined ? seconds : -1 },
        positions: { "1": { seconds, at, source: "device", pending: false, ...(finishedAt === undefined ? {} : { finishedAt }) } },
      },
    });
    // Removed at 600, played on and removed again at 900, then finished and its Up Next card removed.
    const first = removedAt(600, t0), second = removedAt(900, t0 + 1000), third = removedAt(0, t0 + 2000, t0 + 2000);
    for (const m of [mergeProfiles(first, second, t0), mergeProfiles(second, first, t0)]) expect(m.watch.hiddenCards).toEqual({ "1": 900 });
    for (const m of [mergeProfiles(second, third, t0), mergeProfiles(third, second, t0)]) expect(m.watch.hiddenCards).toEqual({ "1": -1 });
  });
  it("hidden cards: a's then b's new keys; subtitle choices: the newer copy's", () => {
    const base = newProfile({ name: "S", icon: "star", isMain: false, settings: defaultPersonalSettings, now: t0 });
    const choice = (id: number, language: string) => ({ subtitleFileID: id, language, release: "r", offset: 0, isOff: false });
    const a: Profile = { ...base, watch: { ...base.watch, hiddenCards: { "1": 10, "2": 20 } }, subtitleChoices: { "1": choice(1, "en"), "2": choice(2, "en") } };
    const b: Profile = {
      ...base, watch: { ...base.watch, hiddenCards: { "2": 99, "3": 30 } }, subtitleChoices: { "2": choice(3, "fr") },
      recentSearches: ["heat"], extra: { kidsMode: true }, updatedAt: t0 + 10_000,
    };
    const m = mergeProfiles(a, b, t0);
    expect(m.watch.hiddenCards).toEqual({ "1": 10, "2": 20, "3": 30 });
    expect(m.subtitleChoices["1"]!.subtitleFileID).toBe(1);
    expect(m.subtitleChoices["2"]!.language).toBe("fr");
    expect(m.recentSearches).toEqual(["heat"]);
    expect(m.extra).toEqual({ kidsMode: true });
    expect(m.updatedAt).toBe(t0 + 10_000);
    expect(mergeProfiles(b, a, t0).extra).toEqual({ kidsMode: true });
  });
  it("a tie keeps a's; version max; createdAt min; IMDb link by its own date", () => {
    const base = sara();
    const a = { ...base, version: 1, createdAt: t0 + 5, imdbLink: "a", imdbLinkAt: t0 + 10 };
    const b = { ...base, version: 2, createdAt: t0 + 1, imdbLink: "b", imdbLinkAt: t0 + 20, name: "Other" };
    const m = mergeProfiles(a, b, t0);
    expect([m.version, m.createdAt, m.imdbLink, m.imdbLinkAt, m.name]).toEqual([2, t0 + 1, "b", t0 + 20, "Sara"]);
  });
  it("the follow log keeps a removal newer than a save, whichever copy is first", () => {
    const base = sara();
    const title = { tmdbID: 7, kind: "movie" as const, title: "Heat" };
    const a = { ...base, followed: [{ title, at: t0 + 3000, removed: true }] };
    const b = { ...base, followed: [{ title, at: t0 + 1000, removed: false }] };
    for (const m of [mergeProfiles(a, b, t0), mergeProfiles(b, a, t0)]) expect(m.followed).toEqual([{ title, at: t0 + 3000, removed: true }]);
  });
  it("same-ms title marks: unwatched wins in either order", () => {
    const base = decodeProfile(fixture("main-defaults.json"));
    const a = { ...base, seen: { "m:1": { watched: true, at: t0 } } };
    const b = { ...base, seen: { "m:1": { watched: false, at: t0 } } };
    expect(mergeProfiles(a, b, t0).seen["m:1"]!.watched).toBe(false);
    expect(mergeProfiles(b, a, t0).seen["m:1"]!.watched).toBe(false);
  });
  it("marks and ratings merge per title even when the older copy has them", () => {
    const base = decodeProfile(fixture("kid.json"));
    const a = { ...base, seen: { "m:1": { watched: true, at: t0 } }, ratings: { "m:1": { value: 8, at: t0 } } };
    const b = {
      ...base, updatedAt: t0 - 10_000,
      seen: { "m:1": { watched: false, at: t0 + 1000 }, "m:2": { watched: true, at: t0 } },
      ratings: { "m:1": { value: null, at: t0 + 1000 }, "m:2": { value: 5, at: t0 } },
    };
    const m = mergeProfiles(a, b, t0);
    expect(m.seen).toEqual({ "m:1": { watched: false, at: t0 + 1000 }, "m:2": { watched: true, at: t0 } });
    expect(m.ratings).toEqual({ "m:1": { value: null, at: t0 + 1000 }, "m:2": { value: 5, at: t0 } });
  });
  it("old unwatched marks are pruned in a merge", () => {
    const base = decodeProfile(fixture("kid.json"));
    const a = { ...base, seen: { "m:1": { watched: false, at: t0 - 100 * 86_400_000 }, "m:2": { watched: true, at: t0 - 100 * 86_400_000 } } };
    expect(Object.keys(mergeProfiles(a, base, t0).seen)).toEqual(["m:2"]);
  });
  it("unread seen and ratings are unioned, the newer copy's value for a key both have", () => {
    const o1 = raw("kid.json");
    o1.seen = { "m:1": { x: 1 }, "m:2": { x: 2 } };
    const o2 = raw("kid.json");
    o2.seen = { "m:2": { x: 22 }, "m:3": { x: 3 } };
    o2.updatedAt = "2027-01-15T09:00:00.000Z";
    const m = mergeProfiles(decodeObject(o1), decodeObject(o2), t0);
    expect(m.unreadSeen).toEqual({ "m:1": { x: 1 }, "m:2": { x: 22 }, "m:3": { x: 3 } });
    expect(mergeProfiles(decodeObject(o1), decodeObject(o1), t0).unreadSeen).toEqual({ "m:1": { x: 1 }, "m:2": { x: 2 } });
    expect(mergeProfiles(decodeProfile(fixture("kid.json")), decodeProfile(fixture("kid.json")), t0).unreadSeen).toBeUndefined();
  });
  it("a cleared PIN newer than a set one wins, and a set one newer than a clear", () => {
    const set = decodeProfile(fixture("main-pin.json"));
    const cleared = decodeProfile(fixture("main-pin-cleared.json"));
    expect(hasKidsPin(mergeProfiles(set, cleared, t0))).toBe(false);
    expect(hasKidsPin(mergeProfiles(cleared, set, t0))).toBe(false);
    const later = { ...set, kidsPin: { ...set.kidsPin!, at: cleared.kidsPin!.at + 1 } };
    expect(hasKidsPin(mergeProfiles(cleared, later, t0))).toBe(true);
  });
  it("a readable PIN beats an unreadable one", () => {
    const set = decodeProfile(fixture("main-pin.json"));
    const o = raw("main-pin.json");
    o.kidsPin = { salt: 5 };
    const unreadable = decodeObject(o);
    expect(mergeProfiles(unreadable, set, t0).kidsPin).toEqual(set.kidsPin);
    expect(mergeProfiles(set, unreadable, t0).unreadKidsPin).toBeUndefined();
    const both = mergeProfiles(unreadable, unreadable, t0);
    expect(both.kidsPin).toBeUndefined();
    expect(both.unreadKidsPin).toEqual({ salt: 5 });
  });
  it("two copies of one main profile stay main, and Kids is cleared on main", () => {
    const kid = decodeProfile(fixture("kid.json"));
    const main = { ...kid, isMain: true };
    const m = mergeProfiles(kid, main, t0);
    expect(m.isMain).toBe(true);
    expect(m.kids).toBeUndefined();
    expect(isKidsProfile(m)).toBe(false);
  });
  it("identity (name, picture, kids) travels together, from b only when newer", () => {
    const kid = decodeProfile(fixture("kid.json"));
    const b = { ...kid, name: "Nika B", picture: { icon: "moon" }, kids: { birthYear: 2016, birthMonth: 2 }, identityAt: kid.identityAt + 1 };
    const m = mergeProfiles(kid, b, t0);
    expect([m.name, m.picture.icon, m.kids]).toEqual(["Nika B", "moon", { birthYear: 2016, birthMonth: 2 }]);
    const m2 = mergeProfiles(b, kid, t0);
    expect([m2.name, m2.kids]).toEqual(["Nika B", { birthYear: 2016, birthMonth: 2 }]);
  });
  it("doesn't change its inputs", () => {
    const a = sara();
    const b = { ...sara(), name: "B", identityAt: a.identityAt + 1, watch: { ...a.watch, positions: {} } };
    const before = [encodeProfile(a), encodeProfile(b)];
    mergeProfiles(a, b, t0);
    expect([encodeProfile(a), encodeProfile(b)]).toEqual(before);
  });
});

describe("sameContent and asSaved", () => {
  it("sameContent ignores only updatedAt", () => {
    const p = decodeProfile(fixture("sara.json"));
    expect(sameContent(p, { ...p, updatedAt: 1 })).toBe(true);
    expect(sameContent(p, { ...p, recentSearches: [] })).toBe(false);
    expect(sameContent(p, { ...p, extra: { x: 1 } })).toBe(false);
  });
  it("asSaved is what put.io will have", () => {
    const p = decodeProfile(fixture("sara.json"));
    const loose = { ...p, createdAt: p.createdAt + 0.4, settings: { ...p.settings, subtitleLanguages: ["fr", "fr", "en"] } };
    const saved = asSaved(loose);
    expect(saved.createdAt).toBe(p.createdAt);
    expect(saved.settings.subtitleLanguages).toEqual(["fr", "en"]);
    expect(asSaved(saved)).toEqual(saved);
  });
  it("a new profile is the same as what it reads back as", () => {
    const p = newProfile({ name: "Sara", icon: "star", isMain: false, settings: defaultPersonalSettings, now: t0 });
    expect(p.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(asSaved(p)).toEqual(p);
    p.settings.smartGet.maxSizeGB = 99;
    expect(defaultPersonalSettings.smartGet.maxSizeGB).toBe(10);
  });
});
