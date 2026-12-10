import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PutioClient, pollDeviceCode, requestDeviceCode } from "../api/putio";
import { pinMatches } from "../lib/kids/kidsPin";
import { encodeProfile, kidsAge } from "../lib/profiles/profileFile";
import { ProfileStore } from "../lib/profiles/profileStore";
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
});
