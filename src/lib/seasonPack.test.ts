import { describe, expect, it } from "vitest";
import type { PutioFile } from "../api/putio";
import { episodeInPackName, packEpisodes, packPlay, packVideos, resolveFinishedPack } from "./seasonPack";

const video = (id: number, name: string, folderName = "Task (2025) S01 (1080p BluRay x265 Ghost)") => ({ id, name, folderName });
const eight = Array.from({ length: 8 }, (_, i) => video(601 + i, `Task (2025) - S01E0${i + 1} - Title.mkv`));

describe("episodeInPackName", () => {
  it("reads the episode from pack file names (as the iPhone app's EpisodeNumbering)", () => {
    const cases: [string, number | undefined, number | undefined][] = [
      ["Task (2025) - S01E03 - Nobodys Stronger (1080p BluRay x265 10bit EAC3 5.1 Ghost).mkv", 1, 3],
      ["Task.S01E07.1080p.HEVC.x265-MeGusta.mkv", 1, 7],
      ["01 - Crossings.mkv", undefined, 1],
      ["Episode 4.mkv", undefined, 4],
      ["E05.mkv", undefined, 5],
      ["Ep 6 - Title.mkv", undefined, 6],
      ["1x08 Title.mkv", 1, 8],
    ];
    for (const [name, season, episode] of cases) {
      const found = episodeInPackName(name);
      expect([found?.season, found?.episode], name).toEqual([season, episode]);
    }
    expect(episodeInPackName("Task.2025.1080p.BluRay.x265.mkv")).toBeUndefined();
  });
});

describe("packEpisodes", () => {
  it("numbers every video in order, the season from the pack when a name has none", () => {
    const found = packEpisodes([video(3, "03 - C.mkv"), video(1, "01 - A.mkv"), video(9, "Featurette.mkv")], 2);
    expect(found).toEqual([{ fileID: 1, season: 2, episode: 1 }, { fileID: 3, season: 2, episode: 3 }]);
  });
});

describe("packPlay", () => {
  it("plays the episode asked for in a pack E01–E08", () => {
    expect(packPlay(eight, { season: 1, episode: 3 })).toEqual({ kind: "play", fileID: 603, episodes: 8 });
  });

  it("says so when the episode asked for isn't in the pack", () => {
    const without = eight.filter((v) => v.id !== 603);
    expect(packPlay(without, { season: 1, episode: 3 })).toEqual({
      kind: "missing", episodes: 7, message: "Season 1 finished, but episode 3 wasn't in it. The other episodes are in your library.",
    });
  });

  it("finds an episode inside a double-episode file", () => {
    expect(packPlay([video(1, "Show.S01E01E02.mkv"), video(3, "Show.S01E03.mkv")], { season: 1, episode: 2 })).toMatchObject({ kind: "play", fileID: 1 });
  });

  it("plays a season's first episode", () => {
    expect(packPlay([eight[4], eight[0]], { season: 1 })).toMatchObject({ kind: "play", fileID: 601 });
  });

  it("leaves one episode's own download alone", () => {
    expect(packPlay([video(1, "Task.S01E03.mkv")], { season: 1, episode: 3 })).toEqual({ kind: "notPack" });
    expect(packPlay(eight, {})).toEqual({ kind: "notPack" });
  });
});

describe("resolveFinishedPack", () => {
  const tree: Record<number, PutioFile[]> = {
    600: [{ id: 610, name: "Subs", file_type: "FOLDER" }, { id: 620, name: "Season 1", file_type: "FOLDER" }, { id: 601, name: "E01.mkv", file_type: "VIDEO" }],
    610: [{ id: 611, name: "E02.mkv", file_type: "VIDEO" }],
    620: [{ id: 621, name: "E02.mkv", file_type: "VIDEO" }, { id: 622, name: "E03.mkv", file_type: "VIDEO" }, { id: 623, name: "notes.txt", file_type: "TEXT" }],
  };
  const putio = {
    file: async (id: number): Promise<PutioFile> => (id === 600 ? { id, name: "Task.S01.1080p", file_type: "FOLDER" } : { id, name: "Task.S01E03.mkv", file_type: "VIDEO" }),
    list: async (id: number) => ({ files: tree[id] ?? [] }),
  };

  it("lists the folder's videos, skipping subtitle folders", async () => {
    expect((await packVideos(putio, 600)).map((v) => v.id).sort()).toEqual([601, 621, 622]);
  });

  it("finds the target episode in a finished pack folder", async () => {
    expect(await resolveFinishedPack(putio, 600, { season: 1, episode: 3 })).toMatchObject({ kind: "play", fileID: 622 });
  });

  it("is notPack for a single file", async () => {
    expect(await resolveFinishedPack(putio, 5, { season: 1, episode: 3 })).toEqual({ kind: "notPack" });
  });
});
