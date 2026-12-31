/** Made-up search results for looking at Versions in development (`VITE_FAKE_PUTIO_VERSIONS=1` with the fake put.io):
 * a popular title's long list, named the ways sources name them (the iPhone app's `-demoManyVersions`). Nothing here
 * can be downloaded: the hashes are one digit repeated. */
const versions: [name: string, size: number, seeders: number][] = [
  ["1080p.WEBRip.10Bit.DDP5.1.x265-NeoNoir", 2_050, 1384], [" [1080p] [WEB] [ABC]", 2_410, 2123],
  ["1080p.AMZN.WEB-DL.DDP5.1.H264-CHORTLE", 9_040, 667], ["1080p.BluRay.x264.DTS-SPARKS", 11_400, 88],
  ["EXTENDED.1080p.BluRay.x265.AAC-VYTO", 3_300, 41], ["1080p.WEB.H264-KINGS", 6_100, 23],
  ["1080p.HDCAM.x264-WORLD", 1_900, 5210], ["1080p.HDRip.LiNE.x264-ONE", 2_200, 87], ["1080p.WEB-DL.AAC.H264-EVO", 4_700, 4],
  ["2160p.UHD.BluRay.REMUX.DV.HDR.HEVC.TrueHD.Atmos-FLUX", 61_800, 96], ["2160p.WEB-DL.DDP5.1.Atmos.DV.HDR10+.H.265-FLUX", 18_200, 412],
  ["2160p.WEB-DL.DDP5.1.HDR.H.265-NTb", 17_300, 230], ["2160p.WEBRip.x265.AAC-RIVET", 5_600, 74],
  ["720p.WEBRip.x264.AAC", 1_100, 312], [" [720p] [WEB] [ABC]", 1_180, 540],
];

/** The answer of the fake source `id` ("fake-a", "fake-b") to `address`, in the shape FAKE_SEARCH_SOURCES reads. The
 * second source has every other version, so some are found on both. */
export function fakeVersions(id: string, address: string): { results: { title: string; hash: string; size: number; seeders: number }[] } {
  const asked = new URL(address).searchParams.get("q") ?? "";
  const results = versions
    .filter((_, i) => id !== "fake-b" || i % 2 === 0)
    .map(([name, megabytes, seeders]) => ({
      title: name.startsWith(" ") ? asked + name : `${asked.replace(/ /g, ".")}.${name}`,
      hash: versions.findIndex(([n]) => n === name).toString(16).repeat(40), size: megabytes * 1_000_000, seeders,
    }));
  return { results };
}
