/** The 12 profile icons for the web: native's names and gradients (`AvatarView.colors`), drawn as small inline SVGs
 * (SF Symbols don't exist in a browser). */
import type { ReactNode } from "react";
import type { ProfileIconName } from "../../lib/profiles/iconNames";

/** Top-left → bottom-right, as native. */
export const ICON_GRADIENTS: Record<ProfileIconName, [string, string]> = {
  popcorn: ["#FF6B4D", "#ED335C"],
  film: ["#6B5CF2", "#4033B3"],
  clapper: ["#33333D", "#737385"],
  masks: ["#D94DE6", "#7333D9"],
  tv: ["#26B3F2", "#1A66D9"],
  game: ["#40D980", "#0D8C73"],
  crown: ["#FFCC40", "#F2801A"],
  star: ["#FF8CBF", "#F24D80"],
  flame: ["#FF8C26", "#E6261A"],
  moon: ["#404D99", "#1A1A4D"],
  paw: ["#B3804D", "#734D26"],
  headphones: ["#4DE6D9", "#1A80B3"],
};

export const ICON_LABELS: Record<ProfileIconName, string> = {
  popcorn: "Popcorn",
  film: "Film",
  clapper: "Clapperboard",
  masks: "Theater masks",
  tv: "TV",
  game: "Game controller",
  crown: "Crown",
  star: "Star",
  flame: "Flame",
  moon: "Moon and stars",
  paw: "Paw print",
  headphones: "Headphones",
};

/** A path with holes (even-odd), in the glyph's colour. */
const cut = (d: string) => <path fillRule="evenodd" clipRule="evenodd" d={d} />;

const shapes: Record<ProfileIconName, ReactNode> = {
  popcorn: (
    <>
      <circle cx="7.4" cy="8.6" r="2.4" />
      <circle cx="10.9" cy="6.6" r="2.7" />
      <circle cx="14.6" cy="7.4" r="2.5" />
      <circle cx="17.2" cy="9.2" r="2" />
      {cut("M4.8 10h14.4l-1.7 11.1a1 1 0 0 1-1 .9H7.5a1 1 0 0 1-1-.9zM9 11.6h1.5l.5 8.8H9.6zM13.5 11.6H15l-.6 8.8H13z")}
    </>
  ),
  film: cut(
    "M4.5 3h15A1.5 1.5 0 0 1 21 4.5v15a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19.5v-15A1.5 1.5 0 0 1 4.5 3z"
      + "M4.6 5h1.8v2H4.6zM4.6 9h1.8v2H4.6zM4.6 13h1.8v2H4.6zM4.6 17h1.8v2H4.6z"
      + "M17.6 5h1.8v2h-1.8zM17.6 9h1.8v2h-1.8zM17.6 13h1.8v2h-1.8zM17.6 17h1.8v2h-1.8z"
      + "M8.2 5h7.6v6H8.2zM8.2 13h7.6v6H8.2z",
  ),
  clapper: (
    <>
      <path d="M3.3 8.4 2.7 6.2a1 1 0 0 1 .7-1.2l15.4-4.1a1 1 0 0 1 1.2.7l.6 2.2z" />
      {cut("M3 10h18v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19.5zM6 10l2 3h2.6l-2-3zM11.6 10l2 3h2.6l-2-3z")}
    </>
  ),
  masks: (
    <>
      {cut("M2 5c2.8-1.2 6.7-1.2 9.5 0v4.8c0 3.6-2.1 6.2-4.75 6.2S2 13.4 2 9.8zM3.9 8.4a1.1.8 0 1 0 2.2 0 1.1.8 0 1 0-2.2 0zM7.4 8.4a1.1.8 0 1 0 2.2 0 1.1.8 0 1 0-2.2 0zM4.6 11.4q2.15 2.6 4.3 0z")}
      {cut("M12.5 9c2.8-1.2 6.7-1.2 9.5 0v4.8c0 3.6-2.1 6.2-4.75 6.2s-4.75-2.6-4.75-6.2zM14.4 12.4a1.1.8 0 1 0 2.2 0 1.1.8 0 1 0-2.2 0zM17.9 12.4a1.1.8 0 1 0 2.2 0 1.1.8 0 1 0-2.2 0zM15.1 17.6q2.15-2.6 4.3 0z")}
    </>
  ),
  tv: (
    <>
      <path d="M4.5 4h15A1.5 1.5 0 0 1 21 5.5v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 15.5v-10A1.5 1.5 0 0 1 4.5 4z" />
      <path d="M7.5 19.2h9a.9.9 0 0 1 0 1.8h-9a.9.9 0 0 1 0-1.8z" />
    </>
  ),
  game: cut(
    "M7 7h10a5 5 0 0 1 4.9 6l-.8 4.1a2.4 2.4 0 0 1-4.1 1.2L14.6 16H9.4L7 18.3a2.4 2.4 0 0 1-4.1-1.2L2.1 13A5 5 0 0 1 7 7z"
      + "M6.2 9.8h1.6v1.6h1.6V13H7.8v1.6H6.2V13H4.6v-1.6h1.6z"
      + "M15.4 11a1 1 0 1 0 2 0 1 1 0 1 0-2 0zM17.4 13.4a1 1 0 1 0 2 0 1 1 0 1 0-2 0z",
  ),
  crown: (
    <>
      <path d="M3 8l4.5 4L12 5l4.5 7L21 8l-1.5 9.5h-15z" />
      <path d="M4.6 19h14.8v2H4.6z" />
      <circle cx="3" cy="7.6" r="1.4" />
      <circle cx="12" cy="4.4" r="1.4" />
      <circle cx="21" cy="7.6" r="1.4" />
    </>
  ),
  star: <path strokeLinejoin="round" strokeWidth="1.6" stroke="currentColor" d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.1l-5.7 3.2 1.2-6.4-4.7-4.4 6.4-.8z" />,
  flame: (
    <path d="M12 2.5c.5 3.2 2.6 4.9 4.3 6.8 1.6 1.8 2.7 3.8 2.7 6.2 0 3.9-3.1 6.5-7 6.5s-7-2.6-7-6.5c0-2.6 1.3-4.6 2.9-6 .2 1.6.9 2.9 2.1 3.6-.3-3.8 1-7.4 2-10.6z" />
  ),
  moon: (
    <>
      <path d="M20.6 13.4A8.6 8.6 0 1 1 10.6 3.4a6.8 6.8 0 0 0 10 10z" />
      <path d="M16.6 4.2l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6zM20.2 8.4l.4 1 1 .4-1 .4-.4 1-.4-1-1-.4 1-.4z" />
    </>
  ),
  paw: (
    <>
      <path d="M12 12.4c-2.6 0-5.5 3.1-5.5 5.4 0 1.6 1.2 2.7 2.8 2.7 1.1 0 1.8-.6 2.7-.6s1.6.6 2.7.6c1.6 0 2.8-1.1 2.8-2.7 0-2.3-2.9-5.4-5.5-5.4z" />
      <ellipse cx="9" cy="6.6" rx="1.8" ry="2.4" />
      <ellipse cx="15" cy="6.6" rx="1.8" ry="2.4" />
      <ellipse cx="4.9" cy="11" rx="1.7" ry="2.1" transform="rotate(-20 4.9 11)" />
      <ellipse cx="19.1" cy="11" rx="1.7" ry="2.1" transform="rotate(20 19.1 11)" />
    </>
  ),
  headphones: (
    <path d="M12 3a9 9 0 0 0-9 9v5.5A2.5 2.5 0 0 0 5.5 20H7a1 1 0 0 0 1-1v-5a1 1 0 0 0-1-1H5v-1a7 7 0 0 1 14 0v1h-2a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1h1.5a2.5 2.5 0 0 0 2.5-2.5V12a9 9 0 0 0-9-9z" />
  ),
};

/** The icon in white, `size` pixels square (an avatar draws it at about 42% of its own size). */
export function ProfileGlyph({ icon, size }: { icon: ProfileIconName; size: number }) {
  return (
    <svg className="profile-glyph" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      {shapes[icon]}
    </svg>
  );
}
