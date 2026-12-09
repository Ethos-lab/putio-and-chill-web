import { describe, expect, it } from "vitest";
import { captures, decodeEntities, HTMLRow, plainText, textBytes, textSize } from "./htmlPicker";
import { decodeSourcesFile, type SourceRecipe } from "./sourcesFile";

function recipe(fields: Record<string, unknown>): SourceRecipe {
  const file = decodeSourcesFile(JSON.stringify({ version: 1, sources: [{
    id: "r", name: "R", type: "html", request: { url: "https://r.example/s" }, rows: { split: "<tr" }, fields,
  }] }));
  expect(file.problems).toEqual([]);
  return file.sources[0];
}

describe("text tools", () => {
  it("captures every match's groups, with . crossing lines and missing groups empty", () => {
    expect(captures("<b>(.*?)</b>(x)?", "<b>a\nb</b> <b>c</b>x")).toEqual([["<b>a\nb</b>", "a\nb", ""], ["<b>c</b>x", "c", "x"]]);
    expect(captures("(", "x")).toEqual([]);
  });

  it("plain text: tags out, entities decoded, whitespace collapsed", () => {
    expect(plainText("<b>Dune&nbsp;Part&#32;Two</b>\n <i>&amp;&quot;x&quot;</i>")).toBe('Dune Part Two &"x"');
    expect(decodeEntities("&#x41;&#66;&lt;&gt;&apos;&amp;lt;")).toBe("AB<>'&lt;");
  });

  it("sizes count in 1024s", () => {
    expect(textBytes("1.5", "GB")).toBe(1_610_612_736);
    expect(textBytes("1,024", "KB")).toBe(1_048_576);
    expect(textBytes("12", "B")).toBe(12);
    expect(textSize(" 3.1 GB ")).toBe(Math.round(3.1 * 1024 ** 3));
    expect(textSize("584 bytes")).toBe(584);
    expect(textSize("${tracker.seeders}")).toBeUndefined();
  });
});

describe("HTMLRow", () => {
  it("takes the first match with text, and searches later fields after it", () => {
    const html = `<a href="/d/1"><img></a> 9.9 GB <a href="/d/1">Name 2.0 GB</a> <span>&nbsp;1.5&nbsp;GB&nbsp;</span> <b>1,234</b>`;
    const row = new HTMLRow(html, recipe({
      name: { regex: '<a href="(/d/[^"]+)">(.*?)</a>', group: 2, text: true, firstWithText: true },
      detail: { regex: '<a href="(/d/[^"]+)">(.*?)</a>', group: 1, textGroup: 2, firstWithText: true },
      size: { regex: ">(?:\\s|&nbsp;)*([\\d.,]+)(?:\\s|&nbsp;)*([KMGT]i?B|B)(?:\\s|&nbsp;)*<", group: 1, unitGroup: 2, after: "name" },
      seeders: { regex: "<b>([\\d,]+)</b>" },
      title: { template: "{name} at {detail}" },
    }));
    expect(row.string("name")).toBe("Name 2.0 GB");
    expect(row.string("detail")).toBe("/d/1");
    expect(row.int("size")).toBe(1_610_612_736);
    expect(row.int("seeders")).toBe(1234);
    expect(row.string("title")).toBe("Name 2.0 GB at /d/1");
    expect(row.string("magnet")).toBeUndefined();
    expect(row.fields.value("name")).toBe("Name 2.0 GB");
  });

  it("a template that names itself is missing, not endless", () => {
    const row = new HTMLRow("<b>x</b>", recipe({ name: { template: "{title}" }, title: { template: "{name} again" } }));
    expect(row.string("name")).toBeUndefined();
  });

  it("a field without a match, or without the group, is missing", () => {
    const row = new HTMLRow("<p>nothing</p>", recipe({ name: { regex: "<b>(x)</b>" }, seeders: { regex: "<p>(n)", group: 3 } }));
    expect(row.string("name")).toBeUndefined();
    expect(row.int("seeders")).toBeUndefined();
  });
});
