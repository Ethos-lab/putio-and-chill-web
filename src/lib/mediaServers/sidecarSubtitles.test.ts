import { describe, expect, it } from "vitest";
import { decodeSubtitleBytes, sidecarsOf, sidecarTags } from "./sidecarSubtitles";

const V = "Sintel (2010).mkv";
describe("sidecar subtitles", () => {
  it.each([
    ["Sintel (2010).srt", { forced: false, sdh: false }],
    ["Sintel (2010).en.srt", { language: "en", forced: false, sdh: false }],
    ["sintel (2010).EN.vtt", { language: "EN", forced: false, sdh: false }],
    ["Sintel (2010).eng.forced.srt", { language: "eng", forced: true, sdh: false }],
    ["Sintel (2010).English.SDH.vtt", { language: "en", forced: false, sdh: true }],
    ["Sintel (2010).en.hi.srt", { language: "en", forced: false, sdh: true }],
    ["Sintel (2010).hi.srt", { language: "hi", forced: false, sdh: false }],
    ["Sintel (2010).pt-BR.srt", { language: "pt-BR", forced: false, sdh: false }],
    ["Sintel (2010).farsi.srt", { language: "fa", forced: false, sdh: false }],
    ["Sintel (2010).und.default.srt", { forced: false, sdh: false }],
    ["Sintel (2010).foreign.srt", { forced: true, sdh: false }],
  ])("%s", (name, tags) => { expect(sidecarTags(name, V)).toEqual(tags); });
  it.each(["Sintel (2010) Part 2.srt", "Sintel (2010).Director's Cut.srt", "Sintel (2010).en.fr.srt", ".Sintel (2010).srt", "Sintel (2010).en.ass", "Other.srt"])(
    "%s isn't the video's", (name) => { expect(sidecarTags(name, V)).toBeUndefined(); });
  it("finds them among a folder's names, in order", () => {
    expect(sidecarsOf(V, ["Sintel (2010).mkv", "Sintel (2010).fr.srt", "x.srt", "Sintel (2010).srt"])).toEqual(["Sintel (2010).fr.srt", "Sintel (2010).srt"]);
  });
});

/** windows-1252's 0x80–0x9F; the rest is Latin-1 (Node's TextDecoder reads "windows-1252" as Latin-1). */
const CP1252_C1 = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ";
/** A string's bytes in a single-byte legacy encoding (the decoder's table, inverted). */
function encode(text: string, encoding: string): Uint8Array {
  const table = new Map<string, number>();
  const decoder = new TextDecoder(encoding);
  for (let b = 0; b < 256; b++) table.set(encoding === "windows-1252" ? (b >= 0x80 && b < 0xa0 ? CP1252_C1[b - 0x80]! : String.fromCharCode(b)) : decoder.decode(new Uint8Array([b])), b);
  return new Uint8Array([...text].map((c) => { const b = table.get(c); if (b === undefined) throw new Error(`${c} isn't in ${encoding}`); return b; }));
}
const utf8Fails = (bytes: Uint8Array) => { try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); return false; } catch { return true; } };

// Native's SubtitleText.decode cases (PlexMinorsTests): UTF-8, else the likeliest of windows-1256, -1251 and -1252,
// else Latin-1.
describe("subtitle text", () => {
  const cue = "1\n00:00:01,000 --> 00:00:03,000\n";
  it("Persian in windows-1256", () => {
    const srt = `${cue}سلام، حال شما چطور است؟ اين يك زيرنويس فارسي است.\n`;
    const bytes = encode(srt, "windows-1256");
    expect(utf8Fails(bytes)).toBe(true);
    expect(decodeSubtitleBytes(bytes)).toBe(srt);
  });
  it("Russian in windows-1251", () => {
    const srt = `${cue}Привет, как дела? Это русские субтитры.\n`;
    expect(decodeSubtitleBytes(encode(srt, "windows-1251"))).toBe(srt);
  });
  it("all-caps Russian in windows-1251 (1256 reads it as Arabic letters, Urdu-only ones among them)", () => {
    const srt = "1\n00:00:01,000 --> 00:00:03,000\nДОБРОЕ УТРО.\n\n2\n00:00:04,000 --> 00:00:06,000\nКАК ДЕЛА?\n\n"
      + "3\n00:00:07,000 --> 00:00:09,000\nХОРОШО, СПАСИБО.\n\n4\n00:00:10,000 --> 00:00:12,000\nПОЕХАЛИ!\n";
    expect(decodeSubtitleBytes(encode(srt, "windows-1251"))).toBe(srt);
  });
  it("Urdu in windows-1256 still reads as Urdu", () => {
    // windows-1256 has Urdu's ہ ں ے ٹ ڈ ڑ but not ی, so ي stands in for it.
    const srt = `${cue}وہ بڑا گھر نہيں ہے. يہ ميري کتاب ٹھيک ہے, ڈاکٹر صاحب.\n`;
    expect(decodeSubtitleBytes(encode(srt, "windows-1256"))).toBe(srt);
  });
  it("French and Spanish in windows-1252", () => {
    for (const line of ["Café crème, déjà vu — à bientôt, señor!", "¿Qué tal? Él está aquí, mañana también.", "Ça été très drôle, n'est-ce pas ?"]) {
      const srt = `${cue}${line}\n`;
      expect(decodeSubtitleBytes(encode(srt, "windows-1252"))).toBe(srt);
    }
  });
  it("Western windows-1252 with symbols other encodings read as letters (£ € ½ À ¿)", () => {
    const lines = [
      "It costs £50, doesn’t it?", "That’s €5 — fine…", "I’ll give you ½ of it.", "À demain, déjà vu.", "¿Qué es esto? Es café.",
      "Señor Muñoz está aquí.", "Schön, über Mädchen.", "30° à Paris", "“Quoted” and ‘single’ — done…",
    ];
    for (const line of lines) {
      const srt = `${cue}${line}\n`;
      expect(decodeSubtitleBytes(encode(srt, "windows-1252"))).toBe(srt);
    }
  });
  it("a longer English SRT with one £, and a French one whose only telling letter is a standalone À", () => {
    const english = "1\n00:00:01,000 --> 00:00:03,000\nWhere were you last night?\n\n"
      + "2\n00:00:04,000 --> 00:00:06,000\nI told you, I was at the office.\n\n"
      + "3\n00:00:07,000 --> 00:00:09,000\nAnd it cost me £200 to get home.\n";
    expect(decodeSubtitleBytes(encode(english, "windows-1252"))).toBe(english);
    const french = "1\n00:00:01,000 --> 00:00:03,000\nÀ demain, alors.\n\n"
      + "2\n00:00:04,000 --> 00:00:06,000\nC'était très bien, déjà fini.\n\n"
      + "3\n00:00:07,000 --> 00:00:09,000\nOù es-tu ? Il a été là.\n";
    expect(decodeSubtitleBytes(encode(french, "windows-1252"))).toBe(french);
  });
  it("UTF-8, with or without a BOM; empty", () => {
    const srt = `${cue}سلام ☃ Café\n`;
    const plain = new TextEncoder().encode(srt);
    expect(decodeSubtitleBytes(plain)).toBe(srt);
    expect(decodeSubtitleBytes(new Uint8Array([0xef, 0xbb, 0xbf, ...plain]))).toBe(srt);
    expect(decodeSubtitleBytes(new Uint8Array())).toBe("");
  });
});
