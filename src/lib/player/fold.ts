/** A name as " words ", lower case, accents and punctuation gone (shared by credits and intro name matching). */
export const foldWords = (text: string) =>
  ` ${text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ")} `;
