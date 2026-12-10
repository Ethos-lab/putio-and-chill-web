/** Server addresses as native's ServerAddress, and whether this page can reach one (spec 2.1). */
export type AddressProblem = "empty" | "invalid" | "insecureRemote";
export class AddressError extends Error {
  constructor(readonly problem: AddressProblem) { super(problem); this.name = "AddressError"; }
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function privateIPv4(host: string): boolean {
  const m = IPV4.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31);
}
function privateIPv6(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (!h.includes(":")) return false;
  if (h === "::1") return true;
  const first = parseInt(h.split(":")[0] || "0", 16);
  return (first & 0xffc0) === 0xfe80 || (first & 0xfe00) === 0xfc00;
}
/** A private IP literal or a `.local` name: what Chromium's Local Network Access lets an https page reach. */
function privateLiteralOrMDNS(host: string): boolean {
  return privateIPv4(host) || privateIPv6(host) || host.toLowerCase().endsWith(".local");
}

export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h === "localhost" || privateLiteralOrMDNS(h)) return true;
  return !h.includes(".") && !h.includes(":") && !IPV4.test(h) && h.length > 0; // a single-label name: "nas"
}

export function normalizeAddress(text: string): string {
  const t = text.trim();
  if (!t) throw new AddressError("empty");
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(t);
  let url: URL;
  try {
    if (hasScheme) url = new URL(t);
    else {
      const probe = new URL(`http://${t}`);
      url = new URL(`${isLocalHost(probe.hostname) ? "http" : "https"}://${t}`);
    }
  } catch {
    throw new AddressError("invalid");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) throw new AddressError("invalid");
  if (url.protocol === "http:" && !isLocalHost(url.hostname)) throw new AddressError("insecureRemote");
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.protocol}//${url.host}${path}`;
}

export type Reach = "direct" | "localNetwork" | "blocked";

export function reachOf(address: string, page: { protocol: string }, localNetworkAccess: boolean): Reach {
  const url = new URL(address);
  if (url.protocol === "https:" || page.protocol === "http:") return "direct";
  return localNetworkAccess && privateLiteralOrMDNS(url.hostname) ? "localNetwork" : "blocked";
}

let lna: Promise<boolean> | undefined;
/** Chromium's Local Network Access (Chrome 142+, Edge): the permission is known to the browser. */
export function detectLocalNetworkAccess(): Promise<boolean> {
  lna ??= (async () => {
    try {
      await navigator.permissions.query({ name: "local-network-access" as PermissionName });
      return true;
    } catch {
      return typeof Request !== "undefined" && "targetAddressSpace" in Request.prototype;
    }
  })();
  return lna;
}

export const REACH_BLOCKED = "This browser can't reach http:// addresses from a secure page. Use the server's https:// address.";
export const REACH_ASKS = "This browser will ask to let Putio & Chill reach devices on your network. Allow it.";
