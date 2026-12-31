/** A pretend put.io for looking at the app in development (`VITE_FAKE_PUTIO=1 npm run dev`). It answers every put.io
 * address the app uses from memory, so nothing reaches api.put.io and no real account is read or changed. main.tsx
 * loads it only in development with that variable set, so it is never in a production build.
 *
 * Seed: the account "alex-fake"; profiles Alex (main, popcorn), Sam (film, with the fake IMDb) and Mia (Kids, 8 years old, paw print);
 * the Kids PIN 1234, made with the app's own PBKDF2 code; two movies and one episode in Movies and TV Series.
 * Sam has a fake IMDb (ratings, check-ins, watchlist); MDBList answers made-up charts and lists to the fake key.
 * Media servers (Jellyfin, Plex and plex.tv, WebDAV) and a folder picker are faked in fakeMediaServers.ts; their
 * requests come through here. A search-sources.json with two made-up sources is added once, so Get shows and the Get
 * gate can be closed by turning both off in Settings.
 * `VITE_FAKE_PUTIO_FAILED=1` adds three failed downloads, two of them for lack of space, with put.io nearly full.
 * `VITE_FAKE_PUTIO_VERSIONS=1` makes the search sources answer with made-up versions, for the Versions list. */
import { PutioClient, type PutioAccount, type PutioFile, type PutioTransfer } from "../api/putio";
import { makePin } from "../lib/kids/kidsPin";
import { defaultPersonalSettings, encodeProfile, newProfile, type Profile } from "../lib/profiles/profileFile";
import { fromBase64, toBase64 } from "../lib/profiles/profileJSON";
import { PROFILES_FOLDER } from "../lib/profiles/profilesFolder";
import { mkvWithChapters } from "../lib/player/chapters/sampleFiles";
import { SOURCES_FILE_NAME } from "../api/sources/recipes/sourcesFile";
import { loadSettings, updateSettings } from "../lib/settings";
import { savePendingTransfers, type PendingTransfer } from "../lib/smartGet";
import { keys } from "../lib/storage";
import { FAKE_IMDB_LINK, FAKE_MDBLIST_KEY, handleDiscovery, ownsDiscovery } from "./fakeDiscovery";
import { fakeVersions } from "./fakeVersions";
import { handleMediaServer, installFakeMediaServers, ownsMediaServer } from "./fakeMediaServers";

/** Found in this module only: a production build must not contain it (see docs/DEVELOPMENT.md). */
export const FAKE_PUTIO_MARKER = "fake-putio-dev-only-7c41e9";
export const FAKE_PUTIO_TOKEN = "fake-putio-token";
export const FAKE_PIN = "1234";
export const FAKE_ACCOUNT: PutioAccount = {
  username: "alex-fake", user_id: 990_001, mail: "alex@example.invalid",
  disk: { avail: 400_000_000_000, size: 500_000_000_000, used: 100_000_000_000 }, trash_size: 0,
};
/** Fixed ids, so a reseed gives the same profiles. */
export const FAKE_PROFILE_IDS = {
  alex: "f0a1e000-0000-4000-8000-00000000a1e5",
  sam: "f0a1e000-0000-4000-8000-0000000005a3",
  mia: "f0a1e000-0000-4000-8000-0000000003a1",
} as const;

/** Where the fake's download links point. `.invalid` never resolves, so nothing leaves the browser. */
const DOWNLOAD_HOST = "fake-putio.invalid";
const STATE_KEY = "pc.fakePutio.v1";
/** Set once the fake search sources were added, so a file deleted afterwards stays deleted. */
const SOURCES_ADDED_KEY = "pc.fakePutio.sourcesAdded.v1";
/** Two made-up search sources at `.invalid` hosts. The fake answers the source proxy itself: with 503, or
 * with made-up versions (fakeVersions.ts) when `VITE_FAKE_PUTIO_VERSIONS=1`. */
export const FAKE_SEARCH_SOURCES = JSON.stringify({
  version: 1,
  sources: ["A", "B"].map((x) => ({
    id: `fake-${x.toLowerCase()}`, name: `Fake Source ${x}`, type: "json",
    request: { url: `https://source-${x.toLowerCase()}.fake.invalid/search?q={query}` },
    results: "results[]", fields: { name: "title", infoHash: "hash", size: "size", seeders: "seeders" },
  })),
}, null, 2);
/** A code shown by sign-in counts as entered at put.io/link after this long. */
const CODE_ENTERED_AFTER_MS = 6_000;

/** Bluey's first episode has a header made on demand (never stored): chapters for Skip Intro and the credits. */
const BLUEY_CHAPTERS = [{ name: "Intro", start: 20, end: 50 }, { name: "Part 1", start: 50 }, { name: "Part 2", start: 200 }, { name: "Credits", start: 380, end: 420 }];
const synthetic = (file: PutioFile) => (file.name.startsWith("Bluey.S01E01") ? mkvWithChapters(BLUEY_CHAPTERS, { viaSeekHead: true, padding: 70_000 }) : undefined);
const BLUEY_SUBTITLES = [
  { key: "en-mkv", language: "English", language_code: "eng", name: "English", source: "mkv" },
  { key: "fr-mkv", language: "French", language_code: "fre", name: "Français", source: "mkv" },
  { key: "en-sdh", language: "English", language_code: "eng", name: "English SDH", source: "opensubtitles" },
  { key: "de", language: "German", language_code: "ger", name: "Deutsch", source: "folder" },
  { key: "x", name: "Track 5" },
];

type FakeFile = PutioFile & { id: number; parent_id: number };
interface TrashEntry { file: FakeFile; inside: FakeFile[]; deleted_at: string }
interface SavedState { version: 3; nextID: number; files: FakeFile[]; trash: TrashEntry[]; bytes: Record<string, string>; startFrom: Record<string, number> }

/** put.io's dates: UTC without a zone. */
const putioDate = (ms: number) => new Date(ms).toISOString().slice(0, 19);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const failure = (status: number, message: string) => json({ status: "ERROR", error_message: message }, status);

export class FakePutio {
  private nextID = 1000;
  private files = new Map<number, FakeFile>();
  private bytes = new Map<number, Uint8Array>();
  private trash: TrashEntry[] = [];
  private startFrom = new Map<number, number>();
  private codes = new Map<string, number>();
  /** Never saved: a reload starts them over. */
  private transfers: PutioTransfer[] = [];
  /** put.io's whole space, when it's nearly full (files and the Trash count); undefined: plenty, always. */
  private capacity?: number;
  /** Called after every change (the browser install saves the state then). */
  onChange?: () => void;

  /** The seeded account; `now` sets the dates and Mia's birth month. */
  static async seeded(now: number): Promise<FakePutio> {
    const fake = new FakePutio();
    const movies = fake.add({ name: "Movies", file_type: "FOLDER", parent_id: 0 }, now);
    const tv = fake.add({ name: "TV Series", file_type: "FOLDER", parent_id: 0 }, now);
    const show = fake.add({ name: "Bluey", file_type: "FOLDER", parent_id: tv.id }, now);
    const video = (name: string, parent: number, minutes: number) =>
      fake.add({ name, parent_id: parent, file_type: "VIDEO", content_type: "video/x-matroska", size: 2_000_000_000, video_metadata: { duration: minutes * 60 } }, now);
    video("Inside.Out.2015.1080p.BluRay.mkv", movies.id, 95);
    const heat = video("Heat.1995.1080p.BluRay.mkv", movies.id, 170);
    video("Bluey.S01E01.1080p.WEB.mkv", show.id, 7);
    const bluey720 = video("Bluey.S01E01.720p.WEB.mkv", show.id, 7);
    fake.startFrom.set(bluey720.id, 180);
    fake.startFrom.set(heat.id, 1_500);

    const folder = fake.add({ name: PROFILES_FOLDER, file_type: "FOLDER", parent_id: 0 }, now);
    for (const profile of await seedProfiles(now)) {
      fake.add({ name: `${profile.id}.json`, file_type: "TEXT", content_type: "application/json", parent_id: folder.id }, now, new TextEncoder().encode(encodeProfile(profile)));
    }
    return fake;
  }

  /** A fake saved by `serialize`; undefined when it can't be read. */
  static restore(text: string): FakePutio | undefined {
    try {
      const saved = JSON.parse(text) as SavedState;
      if (saved.version !== 3) return undefined;
      const fake = new FakePutio();
      fake.nextID = saved.nextID;
      for (const file of saved.files) fake.files.set(file.id, file);
      fake.trash = saved.trash;
      for (const [id, base64] of Object.entries(saved.bytes)) {
        const data = fromBase64(base64);
        if (data) fake.bytes.set(Number(id), data);
      }
      for (const [id, seconds] of Object.entries(saved.startFrom)) fake.startFrom.set(Number(id), seconds);
      return fake;
    } catch {
      return undefined;
    }
  }

  serialize(): string {
    const bytes: Record<string, string> = {};
    for (const [id, data] of this.bytes) bytes[id] = toBase64(data);
    const saved: SavedState = { version: 3, nextID: this.nextID, files: [...this.files.values()], trash: this.trash, bytes, startFrom: Object.fromEntries(this.startFrom) };
    return JSON.stringify(saved);
  }

  /** Whether the address is one this fake answers (and so must never go to the network). */
  static owns(url: URL, origin?: string): boolean {
    if (url.hostname === DOWNLOAD_HOST || url.hostname === "put.io" || url.hostname.endsWith(".put.io")) return true;
    // IMDb (through the app's proxy) and MDBList: fake answers, so no real account or key is used.
    if (ownsDiscovery(url, origin)) return true;
    // Jellyfin, Plex, plex.tv and WebDAV: the fake servers.
    if (ownsMediaServer(url)) return true;
    // The dev source proxy would send the fake token on to api.put.io.
    return origin !== undefined && url.origin === origin && url.pathname.startsWith("/proxy/source/");
  }

  /** put.io's answer to the request. */
  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (ownsMediaServer(url)) return handleMediaServer(request, Date.now);
    if (url.hostname === "api.mdblist.com" || url.pathname === "/proxy/imdb/") return handleDiscovery(request);
    if (url.hostname === DOWNLOAD_HOST) return this.download(url, request);
    if (url.pathname.startsWith("/proxy/source/") && import.meta.env.VITE_FAKE_PUTIO_VERSIONS === "1") {
      return Response.json(fakeVersions(url.pathname.split("/")[3]!, url.searchParams.get("url")!));
    }
    if (url.pathname.startsWith("/proxy/source/")) return failure(503, "Search sources aren't read with the fake put.io.");
    if (url.hostname === "upload.put.io" && url.pathname === "/v2/files/upload" && request.method === "POST") {
      return this.authorized(request) ? this.upload(request) : failure(401, "Invalid token");
    }
    if (url.hostname !== "api.put.io" || !url.pathname.startsWith("/v2/")) return failure(404, "Not found");
    const path = url.pathname.slice("/v2/".length);
    // The code sign-in carries no token.
    if (path.startsWith("oauth2/oob/code")) return this.codeSignIn(path);
    if (!this.authorized(request)) return failure(401, "Invalid token");
    const form = request.method === "POST" ? new URLSearchParams(await request.text()) : new URLSearchParams();
    return this.answer(request.method, path, url.searchParams, form);
  }

  /** A fetch over `handle`; anything else goes to `passThrough`. */
  fetchWith(passThrough: typeof fetch, origin?: string): typeof fetch {
    return async (input, init) => {
      const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(href, origin ?? "http://localhost");
      if (!FakePutio.owns(url, origin)) return passThrough(input, init);
      return this.handle(input instanceof Request ? new Request(input, init) : new Request(url, init));
    };
  }

  private authorized(request: Request): boolean {
    const auth = request.headers.get("authorization") ?? "";
    return auth === `token ${FAKE_PUTIO_TOKEN}` || auth === `Bearer ${FAKE_PUTIO_TOKEN}`;
  }

  private answer(method: string, path: string, query: URLSearchParams, form: URLSearchParams): Response {
    const ids = (value: string | null) => (value ?? "").split(",").filter(Boolean).map(Number);
    switch (`${method} ${path}`) {
      case "GET account/info": return json({ info: { ...FAKE_ACCOUNT, ...this.disk(), trash_size: this.trashSize() } });
      case "GET files/list": {
        const parent = Number(query.get("parent_id") ?? 0);
        if (parent !== 0 && this.files.get(parent)?.file_type !== "FOLDER") return failure(404, "Folder not found");
        return json({ parent: this.fileOrRoot(parent), files: this.children(parent) });
      }
      case "GET files/search": {
        const words = (query.get("query") ?? "").toLowerCase();
        return json({ files: [...this.files.values()].filter((f) => f.name.toLowerCase().includes(words)) });
      }
      case "POST files/create-folder": return json({ file: this.add({ name: form.get("name") ?? "New folder", file_type: "FOLDER", parent_id: Number(form.get("parent_id") ?? 0) }, Date.now()) });
      case "POST files/delete": this.remove(ids(form.get("file_ids"))); return json({ status: "OK" });
      case "POST files/rename": {
        const file = this.files.get(Number(form.get("file_id")));
        if (!file) return failure(404, "File not found");
        this.update(file, { name: form.get("name") ?? file.name });
        return json({ status: "OK" });
      }
      case "POST files/move": {
        const parent = Number(form.get("parent_id") ?? 0);
        for (const id of ids(form.get("file_ids"))) { const f = this.files.get(id); if (f) this.update(f, { parent_id: parent }); }
        return json({ status: "OK" });
      }
      case "POST files/copy": {
        const file = this.files.get(Number(form.get("file_id")));
        if (!file) return failure(404, "File not found");
        return json({ file: this.copy(file, Number(form.get("parent_id") ?? 0)) });
      }
      case "GET trash/list": return json({ files: this.trash.map((t) => ({ ...t.file, deleted_at: t.deleted_at })), trash_size: this.trashSize() });
      case "POST trash/restore": this.restoreTrash(ids(form.get("file_ids"))); return json({ status: "OK" });
      case "POST trash/delete": this.dropTrash(ids(form.get("file_ids"))); return json({ status: "OK" });
      case "POST trash/empty": this.dropTrash(this.trash.map((t) => t.file.id)); return json({ status: "OK" });
      case "GET transfers/list": return json({ transfers: this.transfers = this.transfers.map((t) => (t.status === "ERROR" ? t : { ...t, status: "DOWNLOADING", percent_done: Math.min((t.percent_done ?? 0) + 7, 95), down_speed: 5_100_000, peers_connected: 9 })) });
      case "POST transfers/retry": {
        const t = this.transfers.find((x) => x.id === Number(form.get("id")));
        if (!t) return failure(404, "Transfer not found");
        const again: PutioTransfer = { id: t.id, name: t.name, size: t.size, status: "IN_QUEUE", percent_done: 0 };
        this.transfers = this.transfers.map((x) => (x === t ? again : x));
        return json({ transfer: again });
      }
      case "POST transfers/add": return failure(400, "The fake put.io doesn't download anything.");
      case "POST transfers/cancel":
      case "POST transfers/clean": {
        const gone = ids(form.get("transfer_ids"));
        this.transfers = this.transfers.filter((t) => !gone.includes(t.id));
        return json({ status: "OK" });
      }
    }
    const match = /^files\/(\d+)(?:\/(.*))?$/.exec(path);
    if (!match) return failure(404, "Not found");
    const id = Number(match[1]);
    const rest = match[2] ?? "";
    const file = this.files.get(id);
    if (!file && !(id === 0 && rest === "")) return failure(404, "File not found");
    const track = /^subtitles\/(.+)$/.exec(rest);
    if (method === "GET" && track) {
      return new Response(`WEBVTT\n\n00:00:01.000 --> 00:06:59.000\n[${decodeURIComponent(track[1]!)}] Fake subtitles\n`, { headers: { "content-type": "text/vtt" } });
    }
    switch (`${method} ${rest}`) {
      case "GET ": return json({ file: id === 0 ? this.fileOrRoot(0) : this.withExtras(file!) });
      case "GET url": return json({ url: `https://${DOWNLOAD_HOST}/download/${id}` });
      case "GET start-from": return json({ start_from: this.startFrom.get(id) ?? 0 });
      case "POST start-from": this.startFrom.set(id, Number(form.get("time") ?? 0)); this.changed(); return json({ status: "OK" });
      case "POST start-from/delete": this.startFrom.delete(id); this.changed(); return json({ status: "OK" });
      case "GET subtitles": return json({ subtitles: this.isBlueyEpisode(id) ? BLUEY_SUBTITLES : [] });
      case "GET mp4": return json({ mp4: { status: "COMPLETED" } });
      case "POST mp4": return json({ status: "OK" });
    }
    return failure(404, "Not found");
  }

  private codeSignIn(path: string): Response {
    if (path === "oauth2/oob/code") {
      const code = `FAKE${String(Math.floor(Math.random() * 90) + 10)}`;
      this.codes.set(code, Date.now());
      return json({ code, qr_code_url: null });
    }
    const code = decodeURIComponent(path.slice("oauth2/oob/code/".length));
    const issued = this.codes.get(code);
    if (issued === undefined) return failure(404, "Code not found");
    return json({ oauth_token: Date.now() - issued >= CODE_ENTERED_AFTER_MS ? FAKE_PUTIO_TOKEN : null });
  }

  private async upload(request: Request): Promise<Response> {
    const form = await request.formData();
    const body = form.get("file");
    const parent = Number(form.get("parent_id") ?? 0);
    if (!(body instanceof Blob)) return failure(400, "No file");
    const name = this.freeName(String(form.get("filename") ?? "upload"), parent);
    const data = new Uint8Array(await body.arrayBuffer());
    const type = name.toLowerCase().endsWith(".jpg") ? "IMAGE" : "TEXT";
    return json({ file: this.add({ name, parent_id: parent, file_type: type, content_type: body.type || undefined }, Date.now(), data) });
  }

  private download(url: URL, request: Request): Response {
    const match = /^\/download\/(\d+)$/.exec(url.pathname);
    const file = match ? this.files.get(Number(match[1])) : undefined;
    const data = file ? this.bytes.get(file.id) ?? synthetic(file) : undefined;
    if (!data) return new Response("Not found", { status: 404 });
    const headers = { "content-type": "application/octet-stream", "accept-ranges": "bytes" };
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("range") ?? "");
    if (range) {
      const start = Number(range[1]);
      const end = Math.min(range[2] ? Number(range[2]) : data.byteLength - 1, data.byteLength - 1);
      if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${data.byteLength}` } });
      const part = data.slice(start, end + 1);
      return new Response(part as Uint8Array<ArrayBuffer>, { status: 206, headers: { ...headers, "content-length": String(part.byteLength), "content-range": `bytes ${start}-${end}/${data.byteLength}` } });
    }
    return new Response(data as Uint8Array<ArrayBuffer>, { headers: { ...headers, "content-length": String(data.byteLength) } });
  }

  /** search-sources.json in the top folder, unless one is there already. */
  addSearchSources(now: number): void {
    if (this.children(0).some((f) => f.name.toLowerCase() === SOURCES_FILE_NAME)) return;
    this.add({ name: SOURCES_FILE_NAME, file_type: "TEXT", content_type: "application/json", parent_id: 0 }, now, new TextEncoder().encode(FAKE_SEARCH_SOURCES));
  }

  /** Three failed downloads, the last two for lack of space, with 1 GB free: they fit once Inside Out went. */
  addFailedDownloads(): PutioTransfer[] {
    this.capacity = this.used() + 1_000_000_000;
    const failed = (id: number, name: string, size: number, error_message: string): PutioTransfer => ({ id, name, size, status: "ERROR", percent_done: 0, error_message });
    return this.transfers = [
      failed(501, "Arrival.2016.1080p", 900_000_000, "No peers were found"),
      failed(502, "Dune.Part.Two.2024.1080p", 1_200_000_000, "Not enough disk space"),
      failed(503, "Severance.S02.1080p", 1_300_000_000, "Not enough disk space"),
    ];
  }

  private used(): number {
    return [...this.files.values()].reduce((sum, f) => sum + (f.size ?? 0), 0) + this.trashSize();
  }

  private disk(): Pick<PutioAccount, "disk"> {
    if (this.capacity === undefined) return {};
    const used = this.used();
    return { disk: { avail: this.capacity - used, size: this.capacity, used } };
  }

  /** Whether the file is Bluey's first episode (any copy): the one that has chapters, subtitles and a test stream. */
  isBlueyEpisode(id: number): boolean {
    return this.files.get(id)?.name.startsWith("Bluey.S01E01") === true;
  }

  /** put.io renames a second file of the same name in a folder: `name (1).ext`. */
  private freeName(name: string, parent: number): string {
    const taken = new Set(this.children(parent).map((f) => f.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    const dot = name.lastIndexOf(".");
    const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
    for (let n = 1; ; n++) if (!taken.has(`${base} (${n})${ext}`.toLowerCase())) return `${base} (${n})${ext}`;
  }

  private add(fields: Omit<FakeFile, "id" | "created_at" | "updated_at" | "size"> & { size?: number }, now: number, data?: Uint8Array): FakeFile {
    const id = this.nextID++;
    const file: FakeFile = { size: data?.byteLength ?? 0, ...fields, id, created_at: putioDate(now), updated_at: putioDate(now) };
    this.files.set(id, file);
    if (data) this.bytes.set(id, data);
    this.changed();
    return file;
  }

  private update(file: FakeFile, fields: Partial<FakeFile>): void {
    this.files.set(file.id, { ...file, ...fields, updated_at: putioDate(Date.now()) });
    this.changed();
  }

  private copy(file: FakeFile, parent: number): FakeFile {
    const data = this.bytes.get(file.id);
    const { id: _id, created_at: _c, updated_at: _u, ...fields } = file;
    const made = this.add({ ...fields, name: this.freeName(file.name, parent), parent_id: parent }, Date.now(), data && new Uint8Array(data));
    for (const child of this.children(file.id)) this.copy(child, made.id);
    return made;
  }

  /** Into the trash with everything inside. */
  private remove(ids: number[]): void {
    for (const id of ids) {
      const file = this.files.get(id);
      if (!file) continue;
      const inside = this.descendants(id);
      for (const f of [file, ...inside]) this.files.delete(f.id);
      this.trash.push({ file, inside, deleted_at: putioDate(Date.now()) });
    }
    this.changed();
  }

  private restoreTrash(ids: number[]): void {
    for (const entry of this.trash.filter((t) => ids.includes(t.file.id))) for (const f of [entry.file, ...entry.inside]) this.files.set(f.id, f);
    this.trash = this.trash.filter((t) => !ids.includes(t.file.id));
    this.changed();
  }

  private dropTrash(ids: number[]): void {
    for (const entry of this.trash.filter((t) => ids.includes(t.file.id))) {
      for (const f of [entry.file, ...entry.inside]) { this.bytes.delete(f.id); this.startFrom.delete(f.id); }
    }
    this.trash = this.trash.filter((t) => !ids.includes(t.file.id));
    this.changed();
  }

  private descendants(id: number): FakeFile[] {
    return this.children(id).flatMap((f) => [f, ...this.descendants(f.id)]);
  }

  private children(parent: number): FakeFile[] {
    return [...this.files.values()].filter((f) => f.parent_id === parent).map((f) => this.withExtras(f));
  }

  private withExtras(file: FakeFile): FakeFile {
    if (file.file_type !== "VIDEO") return file;
    return { ...file, start_from: this.startFrom.get(file.id) ?? 0, is_mp4_available: true, need_convert: false };
  }

  private fileOrRoot(id: number): PutioFile {
    return id === 0 ? { id: 0, name: "Your Files", file_type: "FOLDER", parent_id: -1 } : this.withExtras(this.files.get(id)!);
  }

  private trashSize(): number {
    return this.trash.reduce((sum, t) => sum + [t.file, ...t.inside].reduce((n, f) => n + (f.size ?? 0), 0), 0);
  }

  private changed(): void {
    this.onChange?.();
  }
}

/** Alex (main, popcorn, holding the Kids PIN 1234), Sam (film, with the fake IMDb) and Mia (Kids, born 8 years before `now`, paw print). */
export async function seedProfiles(now: number): Promise<Profile[]> {
  const make = (id: string, name: string, icon: "popcorn" | "film" | "paw", isMain: boolean) =>
    newProfile({ id, name, icon, isMain, settings: defaultPersonalSettings, now });
  const alex: Profile = { ...make(FAKE_PROFILE_IDS.alex, "Alex", "popcorn", true), kidsPin: await makePin(FAKE_PIN, now) };
  const sam: Profile = { ...make(FAKE_PROFILE_IDS.sam, "Sam", "film", false), imdbLink: FAKE_IMDB_LINK, imdbLinkAt: now };
  const today = new Date(now);
  const mia: Profile = { ...make(FAKE_PROFILE_IDS.mia, "Mia", "paw", false), kids: { birthYear: today.getFullYear() - 8, birthMonth: today.getMonth() + 1 } };
  return [alex, sam, mia];
}

/** Makes this page talk to the fake instead of put.io: fetch, the stream address and the sign-in. Refuses on an
 * address that holds a real put.io sign-in, so a real person's local history is never mixed with the fake's. The
 * fake's files are kept in this browser (clear the site's data to start over). */
export async function installFakePutio(): Promise<void> {
  const stored = localStorage.getItem(keys.putioToken);
  if (stored !== null && stored !== FAKE_PUTIO_TOKEN) {
    throw new Error("This address is signed in to a real put.io account. Run the fake put.io on its own port (VITE_FAKE_PUTIO=1 npm run dev uses 5174).");
  }
  const saved = localStorage.getItem(STATE_KEY);
  const fake = (saved ? FakePutio.restore(saved) : undefined) ?? (await FakePutio.seeded(Date.now()));
  const save = () => {
    try { localStorage.setItem(STATE_KEY, fake.serialize()); } catch { /* too big for storage: kept until reload */ }
  };
  fake.onChange = save;
  save();
  window.fetch = fake.fetchWith(window.fetch.bind(window), window.location.origin);
  // Bluey streams the test pattern from .fake-media/ when it was made; any other video fails in the player on purpose.
  const hasMedia = await fetch("/fake-media/bluey/index.m3u8", { method: "HEAD" }).then((r) => r.ok && (r.headers.get("content-type") ?? "").includes("mpegurl"), () => false);
  PutioClient.prototype.hlsURL = function (fileID: number) {
    return hasMedia && fake.isBlueyEpisode(fileID) ? "/fake-media/bluey/index.m3u8" : `https://${DOWNLOAD_HOST}/hls/${fileID}.m3u8`;
  };
  // Media servers: their streams play the same test media; the sample video is for WebDAV and the fake folder.
  const hasSample = await fetch("/fake-media/sample.mp4", { method: "HEAD" }).then((r) => r.ok && (r.headers.get("content-type") ?? "").includes("mp4"), () => false);
  installFakeMediaServers({ hls: hasMedia, mp4: hasSample });
  // Get needs search sources: two made-up ones, once (turn both off in Settings to close the Get gate).
  if (!localStorage.getItem(SOURCES_ADDED_KEY)) {
    fake.addSearchSources(Date.now());
    localStorage.setItem(SOURCES_ADDED_KEY, "1");
  }
  // Failed downloads and too little space, for Retry and making room.
  if (import.meta.env.VITE_FAKE_PUTIO_FAILED === "1") {
    const titles: Pick<PendingTransfer, "tmdbID" | "kind" | "title" | "season">[] = [{ tmdbID: 329865, kind: "movie", title: "Arrival" }, { tmdbID: 693134, kind: "movie", title: "Dune: Part Two" }, { tmdbID: 95396, kind: "tv", title: "Severance", season: 2 }];
    savePendingTransfers(fake.addFailedDownloads().map((t, i) => ({ ...titles[i]!, transferID: t.id, releaseName: t.name!, addedAt: Date.now() - 3_600_000 })));
  }
  // MDBList's rows need a key: the fake one, which only the fake MDBList accepts.
  if (!loadSettings().mdblistKey) updateSettings({ mdblistKey: FAKE_MDBLIST_KEY });
  if (stored === null) localStorage.setItem(keys.putioToken, FAKE_PUTIO_TOKEN);
  console.info(`[${FAKE_PUTIO_MARKER}] Fake put.io: nothing reaches api.put.io. Profiles Alex, Sam and Mia (Kids); the Kids PIN is ${FAKE_PIN}. Bluey plays a test stream when "npm run fake:media" has been run. Sam has a fake IMDb; MDBList's rows use made-up charts. Fake Jellyfin (Quick Connect approves after 6 s; alex / fake), Plex (code FAKE), WebDAV at dav.fake.invalid (alex / fake) and a Home Videos folder. Two fake search sources (Settings → Search Sources). fakeMediaServers.reports() lists the servers' playback reports.`);
}
