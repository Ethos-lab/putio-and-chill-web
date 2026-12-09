/** A profile's picture (native `AvatarView`): its photo, or its icon on its own gradient; round, one component in
 * every size. Decorative: what it's for is said by the control around it. */
import { useEffect, useState } from "react";
import { iconNamed } from "../../lib/profiles/iconNames";
import type { Profile } from "../../lib/profiles/profileFile";
import { ICON_GRADIENTS, ProfileGlyph } from "./profileIcons";

export function Avatar({ profile, photo, size }: { profile: Pick<Profile, "id" | "name" | "picture">; photo?: Blob; size: number }) {
  // As native: the photo only while the profile says it has one (a removed photo's bytes may still be held).
  const shown = photo && profile.picture.photoAt !== undefined ? photo : undefined;
  const url = useObjectURL(shown);
  const icon = iconNamed(profile.picture.icon);
  const [from, to] = ICON_GRADIENTS[icon];
  return (
    <span className="profile-avatar" aria-hidden="true"
      style={{ width: size, height: size, background: url ? "#000" : `linear-gradient(135deg, ${from}, ${to})` }}>
      {url ? <img src={url} alt="" width={size} height={size} draggable={false} /> : <ProfileGlyph icon={icon} size={Math.round(size * 0.42)} />}
    </span>
  );
}

/** An address for the photo while it's shown, let go afterwards. */
function useObjectURL(blob: Blob | undefined): string | undefined {
  const [url, setURL] = useState<string>();
  useEffect(() => {
    if (!blob) {
      setURL(undefined);
      return;
    }
    const made = URL.createObjectURL(blob);
    setURL(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return blob ? url : undefined;
}
