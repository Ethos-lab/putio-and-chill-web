// Test media for fake mode (VITE_FAKE_PUTIO=1), served by the dev server at /fake-media/:
// - bluey/index.m3u8: a 7-minute test pattern with a clock and a tone, as HLS, for put.io's Bluey and the Jellyfin and
//   Plex streams;
// - sample.mp4: 7 minutes, 640×360, H.264 + AAC (testsrc2 and a 440 Hz tone), for WebDAV and the fake folder.
// A file that is there already is kept. Each is written under a temporary name and renamed once ffmpeg finished, so an
// interrupted run leaves nothing that a later run would keep. Needs ffmpeg.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";

if (spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status !== 0) {
  console.error("ffmpeg isn't installed (on a Mac: brew install ffmpeg).");
  process.exit(1);
}

function ffmpeg(args) {
  const result = spawnSync("ffmpeg", ["-y", ...args], { stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const bluey = ".fake-media/bluey";
if (existsSync(`${bluey}/index.m3u8`)) {
  console.log(`${bluey}/index.m3u8 is there already.`);
} else {
  // The playlist names its segments relatively, so the whole folder can be renamed.
  const temp = ".fake-media/bluey.tmp";
  rmSync(temp, { recursive: true, force: true });
  mkdirSync(temp, { recursive: true });
  ffmpeg([
    "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=25:duration=420", "-f", "lavfi", "-i", "sine=frequency=440:duration=420",
    "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-g", "150", "-c:a", "aac", "-b:a", "96k",
    "-f", "hls", "-hls_time", "6", "-hls_playlist_type", "vod", "-hls_segment_filename", `${temp}/seg%03d.ts`, `${temp}/index.m3u8`,
  ]);
  rmSync(bluey, { recursive: true, force: true });
  renameSync(temp, bluey);
}

const sample = ".fake-media/sample.mp4";
if (existsSync(sample)) {
  console.log(`${sample} is there already.`);
} else {
  mkdirSync(".fake-media", { recursive: true });
  const temp = ".fake-media/sample.tmp.mp4";
  ffmpeg([
    "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25:duration=420", "-f", "lavfi", "-i", "sine=frequency=440:duration=420",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-pix_fmt", "yuv420p", "-g", "50", "-c:a", "aac", "-b:a", "64k",
    "-movflags", "+faststart", "-shortest", temp,
  ]);
  renameSync(temp, sample);
}
