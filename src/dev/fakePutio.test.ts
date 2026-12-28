import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PutioClient, pollDeviceCode, requestDeviceCode } from "../api/putio";
import { pinMatches } from "../lib/kids/kidsPin";
import { encodeProfile, kidsAge } from "../lib/profiles/profileFile";
import { ProfileStore } from "../lib/profiles/profileStore";
import { mkvChapters } from "../lib/player/chapters/mkv";
import { rangeReader } from "../lib/player/chapters/rangeReader";
import { decodeSourcesFile } from "../api/sources/recipes/sourcesFile";
import { lookupSourcesFile } from "../lib/sourcesFileLookup";
import { FAKE_IMDB_LINK } from "./fakeDiscovery";
import { FAKE_ACCOUNT, FAKE_PIN, FAKE_PROFILE_IDS, FAKE_PUTIO_TOKEN, FakePutio, seedProfiles } from "./fakePutio";

const now = Date.UTC(2026, 11, 9, 12);

/** Every request goes to the fake; anything it doesn't own fails the test instead of reaching the network. */
function useFake(fake: FakePutio) {
  const network = vi.fn(async () => { throw new Error("The network was asked."); });
  vi.stubGlobal("fetch", fake.fetchWith(network as unknown as typeof fetch));
  return network;
}

describe("FakePutio", () => {
  let fake: FakePutio;
  let network: ReturnType<typeof useFake>;
  beforeEach(async () => {
    fake = await FakePutio.seeded(now);
    network = useFake(fake);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    expect(network).not.toHaveBeenCalled();
  });

  it("its profiles folder round-trips through ProfileStore", async () => {
    const store = new ProfileStore(new PutioClient(FAKE_PUTIO_TOKEN));
    const { profiles, unreadable } = await store.listing();
    expect(unreadable.size).toBe(0);
    const byName = Object.fromEntries(profiles.map((p) => [p.name, p]));
    expect(Object.keys(byName).sort()).toEqual(["Alex", "Mia", "Sam"]);
    expect(byName.Alex).toMatchObject({ id: FAKE_PROFILE_IDS.alex, isMain: true, picture: { icon: "popcorn" } });
    expect(byName.Sam).toMatchObject({ isMain: false, picture: { icon: "film" } });
    expect(byName.Mia).toMatchObject({ isMain: false, picture: { icon: "paw" } });
    expect(kidsAge(byName.Mia!, now)).toBe(8);
    expect(await pinMatches(byName.Alex!.kidsPin, FAKE_PIN)).toBe(true);
    expect(await pinMatches(byName.Alex!.kidsPin, "0000")).toBe(false);
    // Byte for byte what was seeded.
    const seeded = await seedProfiles(now);
    expect(encodeProfile(byName.Sam!)).toBe(encodeProfile(seeded.find((p) => p.name === "Sam")!));

    // Save, photo, delete: all through the fake.
    await store.save({ ...byName.Sam!, name: "Sammy", identityAt: now + 1, updatedAt: now + 1 }, { mustExist: true });
    const photo = new Uint8Array([0xff, 0xd8, 1, 2, 3]);
    await store.savePhoto(FAKE_PROFILE_IDS.sam, new Blob([photo], { type: "image/jpeg" }));
    const again = await store.listing();
    expect(again.profiles.map((p) => p.name).sort()).toEqual(["Alex", "Mia", "Sammy"]);
    expect(new Uint8Array(await (await store.photo(FAKE_PROFILE_IDS.sam))!.arrayBuffer())).toEqual(photo);
    // One file per profile is left: the older copy went (and out of the trash).
    const client = new PutioClient(FAKE_PUTIO_TOKEN);
    const folder = (await client.list(0)).files.find((f) => f.name === "Putio & Chill Profiles")!;
    expect((await client.list(folder.id)).files.filter((f) => f.name.startsWith(FAKE_PROFILE_IDS.sam)).map((f) => f.name).sort())
      .toEqual([`${FAKE_PROFILE_IDS.sam} (1).json`, `${FAKE_PROFILE_IDS.sam}.jpg`]);
    expect((await client.trash()).files).toEqual([]);

    await store.delete(FAKE_PROFILE_IDS.sam);
    expect((await store.listing()).profiles.map((p) => p.name).sort()).toEqual(["Alex", "Mia"]);
  });

  it("survives being saved and restored", async () => {
    const restored = FakePutio.restore(fake.serialize())!;
    vi.stubGlobal("fetch", restored.fetchWith(network as unknown as typeof fetch));
    expect((await new ProfileStore(new PutioClient(FAKE_PUTIO_TOKEN)).listing()).profiles).toHaveLength(3);
  });

  it("answers the account, the library and positions, and refuses another token", async () => {
    const client = new PutioClient(FAKE_PUTIO_TOKEN);
    expect(await client.account()).toMatchObject({ username: FAKE_ACCOUNT.username, user_id: FAKE_ACCOUNT.user_id });
    const top = (await client.list(0)).files.map((f) => f.name);
    expect(top).toEqual(expect.arrayContaining(["Movies", "TV Series", "Putio & Chill Profiles"]));
    const movies = (await client.list(0)).files.find((f) => f.name === "Movies")!;
    const heat = (await client.list(movies.id)).files.find((f) => f.name.startsWith("Heat"))!;
    expect(await client.getStartFrom(heat.id)).toBe(1_500);
    await client.setStartFrom(heat.id, 60);
    expect((await client.file(heat.id)).start_from).toBe(60);
    expect(await client.transfers()).toEqual([]);
    await expect(client.addTransfer("magnet:?xt=urn:btih:0")).rejects.toMatchObject({ status: 400 });
    await expect(new PutioClient("someone-else").account()).rejects.toMatchObject({ status: 401 });
  });

  it("has failed downloads and too little space when asked, and counts the Trash as used", async () => {
    const fake = await FakePutio.seeded(now);
    fake.addFailedDownloads();
    vi.stubGlobal("fetch", fake.fetchWith((() => { throw new Error("network"); }) as typeof fetch));
    const client = new PutioClient(FAKE_PUTIO_TOKEN);
    const avail = async () => (await client.account()).disk!.avail;
    expect((await client.transfers()).map((t) => t.status)).toEqual(["ERROR", "ERROR", "ERROR"]);
    expect(await avail()).toBe(1_000_000_000);
    const movies = (await client.list(0)).files.find((f) => f.name === "Movies")!;
    const movie = (await client.list(movies.id)).files.find((f) => f.name.startsWith("Inside.Out"))!;
    await client.deleteFiles([movie.id]);
    expect(await avail()).toBe(1_000_000_000);
    await client.deleteFromTrash([movie.id]);
    expect(await avail()).toBe(3_000_000_000);
    expect(await client.retryTransfer(502)).toMatchObject({ id: 502, status: "IN_QUEUE" });
    expect((await client.transfers()).map((t) => t.status)).toEqual(["ERROR", "DOWNLOADING", "ERROR"]);
    await client.cleanTransfers([501]);
    expect(await client.transfers()).toHaveLength(2);
  });

  it("signs in with a code once it counts as entered", async () => {
    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      const { code } = await requestDeviceCode("1");
      expect(await pollDeviceCode(code)).toBeNull();
      vi.setSystemTime(now + 6_000);
      expect(await pollDeviceCode(code)).toBe(FAKE_PUTIO_TOKEN);
    } finally {
      vi.useRealTimers();
    }
  });

  it("has a second Bluey copy that continues at 3:00", async () => {
    const client = new PutioClient(FAKE_PUTIO_TOKEN);
    const tv = (await client.list(0)).files.find((f) => f.name === "TV Series")!;
    const show = (await client.list(tv.id)).files.find((f) => f.name === "Bluey")!;
    const names = (await client.list(show.id)).files.map((f) => f.name);
    expect(names).toEqual(expect.arrayContaining(["Bluey.S01E01.1080p.WEB.mkv", "Bluey.S01E01.720p.WEB.mkv"]));
    const copy = (await client.list(show.id)).files.find((f) => f.name.includes("720p"))!;
    expect(await client.getStartFrom(copy.id)).toBe(180);
  });

  it("answers Range reads of a Bluey file with synthetic chapters", async () => {
    const client = new PutioClient(FAKE_PUTIO_TOKEN);
    const tv = (await client.list(0)).files.find((f) => f.name === "TV Series")!;
    const show = (await client.list(tv.id)).files.find((f) => f.name === "Bluey")!;
    const file = (await client.list(show.id)).files.find((f) => f.name.includes("1080p"))!;
    const { url } = (await (await fetch(`https://api.put.io/v2/files/${file.id}/url`, { headers: { authorization: `token ${FAKE_PUTIO_TOKEN}` } })).json()) as { url: string };
    const ranged = await fetch(url, { headers: { Range: "bytes=0-15" } });
    expect(ranged.status).toBe(206);
    expect(ranged.headers.get("content-range")).toMatch(/^bytes 0-15\//);
    const head = new Uint8Array(await ranged.arrayBuffer());
    expect(head).toHaveLength(16);
    expect([...head.slice(0, 4)]).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    const whole = await fetch(url);
    expect(whole.status).toBe(200);
    expect((await whole.arrayBuffer()).byteLength).toBeGreaterThan(70_000);
    const chapters = await mkvChapters(rangeReader(url, fake.fetchWith(network as unknown as typeof fetch)));
    expect(chapters.map((c) => [c.name, c.start, c.end])).toEqual([["Intro", 20, 50], ["Part 1", 50, undefined], ["Part 2", 200, undefined], ["Credits", 380, 420]]);
  });

  it("lists five subtitle tracks for Bluey and none for Heat", async () => {
    const client = new PutioClient(FAKE_PUTIO_TOKEN);
    const movies = (await client.list(0)).files.find((f) => f.name === "Movies")!;
    const heat = (await client.list(movies.id)).files.find((f) => f.name.startsWith("Heat"))!;
    const tv = (await client.list(0)).files.find((f) => f.name === "TV Series")!;
    const show = (await client.list(tv.id)).files.find((f) => f.name === "Bluey")!;
    const bluey = (await client.list(show.id)).files.find((f) => f.name.includes("1080p"))!;
    const get = async (id: number, path: string) => fetch(`https://api.put.io/v2/files/${id}/${path}`, { headers: { authorization: `token ${FAKE_PUTIO_TOKEN}` } });
    expect(((await (await get(bluey.id, "subtitles")).json()) as { subtitles: unknown[] }).subtitles).toHaveLength(5);
    expect(((await (await get(heat.id, "subtitles")).json()) as { subtitles: unknown[] }).subtitles).toEqual([]);
    const vtt = await (await get(bluey.id, "subtitles/en-mkv?format=webvtt")).text();
    expect(vtt.startsWith("WEBVTT")).toBe(true);
    expect(vtt).toContain("[en-mkv]");
  });

  it("adds two made-up search sources once, read as the app reads them", async () => {
    fake.addSearchSources(now);
    fake.addSearchSources(now);
    const found = await lookupSourcesFile(FAKE_PUTIO_TOKEN);
    const file = decodeSourcesFile(found!.text);
    expect(file.problems).toEqual([]);
    expect(file.sources.map((s) => s.name)).toEqual(["Fake Source A", "Fake Source B"]);
    const top = await new PutioClient(FAKE_PUTIO_TOKEN).list(0);
    expect(top.files.filter((f) => f.name === "search-sources.json")).toHaveLength(1);
  });

  it("sends the media servers' requests to the fake servers, never the network", async () => {
    for (const href of ["https://plex.tv/api/v2/pins", "https://jellyfin.fake.invalid/", "https://dav.fake.invalid/", "https://relay.fake-plex.invalid:8443/"]) {
      expect(FakePutio.owns(new URL(href))).toBe(true);
    }
    expect(FakePutio.owns(new URL("https://jellyfin.example.com/"))).toBe(false);
    const info = await (await fetch("https://jellyfin.fake.invalid/System/Info/Public")).json();
    expect(info.ServerName).toBe("Fake Jellyfin");
  });
});

describe("discovery in fake mode", () => {
  it("Sam has the fake IMDb", async () => {
    const [alex, sam, mia] = await seedProfiles(now);
    expect(sam.imdbLink).toBe(FAKE_IMDB_LINK);
    expect(alex.imdbLink).toBeUndefined();
    expect(mia.imdbLink).toBeUndefined();
  });

  it("answers IMDb and MDBList itself", () => {
    expect(FakePutio.owns(new URL("https://api.mdblist.com/lists/top"), "http://localhost:5174")).toBe(true);
    expect(FakePutio.owns(new URL("http://localhost:5174/proxy/imdb/"), "http://localhost:5174")).toBe(true);
  });
});
