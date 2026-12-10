// A 7-minute test pattern with a clock and a tone, as HLS, for the fake put.io's Bluey files.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";

const out = ".fake-media/bluey";
mkdirSync(out, { recursive: true });
const result = spawnSync("ffmpeg", [
  "-y", "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=25:duration=420", "-f", "lavfi", "-i", "sine=frequency=440:duration=420",
  "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-g", "150", "-c:a", "aac", "-b:a", "96k",
  "-f", "hls", "-hls_time", "6", "-hls_playlist_type", "vod", "-hls_segment_filename", `${out}/seg%03d.ts`, `${out}/index.m3u8`,
], { stdio: "inherit" });
process.exit(result.status ?? 1);
