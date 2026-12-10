/** plex.tv: PIN sign-in, the account and the servers it reaches (a port of native's PlexClient, plex.tv half). The
 * account token goes in the X-Plex-Token header only. */
import { HttpError, requestJSON, type Requester } from "../http";
import type { PlexConnection } from "../store";
import { plexHeaders } from "./plexHeaders";

export type { PlexConnection };
export interface PlexResource { serverID: string; name: string; accessToken: string; connections: PlexConnection[] }

const API_BASE = "https://plex.tv/api/v2";
const TIMEOUT_MS = 8000;

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
/** As native's loose bool: true, a non-zero number, or "1" / "true". */
function looseBool(v: unknown): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") return ["1", "true"].includes(v.toLowerCase());
  return false;
}
function hasHost(uri: string): boolean {
  try { return new URL(uri).hostname !== ""; } catch { return false; }
}

function connection(v: unknown): PlexConnection | undefined {
  if (!isObject(v)) return undefined;
  const uri = str(v.uri);
  if (uri === undefined || !hasHost(uri)) return undefined;
  return { uri, isLocal: looseBool(v.local), isRelay: looseBool(v.relay) };
}

/** A resource that provides a server and names itself, with its token; anything else is left out. */
function resource(v: unknown): PlexResource | undefined {
  if (!isObject(v)) return undefined;
  const provides = str(v.provides) ?? "";
  if (!provides.split(",").includes("server")) return undefined;
  const name = str(v.name);
  const serverID = str(v.clientIdentifier);
  const accessToken = str(v.accessToken);
  if (name === undefined || serverID === undefined || !accessToken) return undefined;
  const list = Array.isArray(v.connections) ? v.connections : [];
  return { serverID, name, accessToken, connections: list.map(connection).filter((c): c is PlexConnection => c !== undefined) };
}

export class PlexTV {
  private readonly r: Requester;
  private readonly base: string;
  constructor(private readonly p: { deviceID: string; fetch: typeof fetch; base?: string }) {
    this.r = { fetch: p.fetch, service: "Plex", timeoutMs: TIMEOUT_MS };
    this.base = p.base ?? API_BASE;
  }

  private init(method: string, token?: string): RequestInit {
    return { method, headers: plexHeaders(this.p.deviceID, token) };
  }

  /** A 4-character code to enter at plex.tv/link. */
  async createPin(signal?: AbortSignal): Promise<{ id: number; code: string }> {
    const v = await requestJSON<Raw>(this.r, `${this.base}/pins`, this.init("POST"), signal);
    if (typeof v.id !== "number" || typeof v.code !== "string") throw new HttpError("Plex", 0);
    return { id: v.id, code: v.code };
  }

  /** The account token once the PIN is claimed; undefined while waiting; "expired" once plex.tv forgot it (404). */
  async pinToken(id: number, signal?: AbortSignal): Promise<string | undefined | "expired"> {
    try {
      const v = await requestJSON<Raw>(this.r, `${this.base}/pins/${id}`, this.init("GET"), signal);
      const token = str(v.authToken);
      return token ? token : undefined;
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) return "expired";
      throw e;
    }
  }

  async user(token: string, signal?: AbortSignal): Promise<{ username: string; uuid: string }> {
    const v = await requestJSON<Raw>(this.r, `${this.base}/user`, this.init("GET", token), signal);
    const uuid = str(v.uuid);
    if (uuid === undefined) throw new HttpError("Plex", 0);
    return { username: str(v.username) ?? str(v.title) ?? "", uuid };
  }

  /** The Plex Media Servers on the account (players and other clients are left out). */
  async servers(token: string, signal?: AbortSignal): Promise<PlexResource[]> {
    const v = await requestJSON<unknown>(this.r, `${this.base}/resources?includeHttps=1&includeRelay=1`, this.init("GET", token), signal);
    if (!Array.isArray(v)) throw new HttpError("Plex", 0);
    return v.map(resource).filter((s): s is PlexResource => s !== undefined);
  }
}
