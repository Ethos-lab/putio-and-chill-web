import { describe, expect, it } from "vitest";
import { PROFILE_ICONS } from "../../lib/profiles/iconNames";
import { ICON_GRADIENTS, ICON_LABELS } from "./profileIcons";

describe("profile icons", () => {
  it("every icon has native's gradient and a label", () => {
    for (const icon of PROFILE_ICONS) {
      expect(ICON_GRADIENTS[icon]).toHaveLength(2);
      for (const colour of ICON_GRADIENTS[icon]) expect(colour).toMatch(/^#[0-9A-F]{6}$/u);
      expect(ICON_LABELS[icon]).toBeTruthy();
    }
    expect(Object.keys(ICON_GRADIENTS).sort()).toEqual([...PROFILE_ICONS].sort());
    expect(ICON_GRADIENTS.popcorn).toEqual(["#FF6B4D", "#ED335C"]);
    expect(ICON_GRADIENTS.headphones).toEqual(["#4DE6D9", "#1A80B3"]);
    expect(PROFILE_ICONS.map((i) => ICON_LABELS[i])).toEqual([
      "Popcorn", "Film", "Clapperboard", "Theater masks", "TV", "Game controller", "Crown", "Star", "Flame", "Moon and stars", "Paw print", "Headphones",
    ]);
  });
});
