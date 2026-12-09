/** Adds a profile (`profile` undefined) or edits one (native `ProfileEditor`): its name, its picture (a photo, or one
 * of the icons), and for a new profile while this browser's history is held, whether it starts with it. Save writes to
 * put.io at once. Delete Profile (not main) asks first. Loaded when it opens, with the photo crop. */
import { useId, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { deleteMessage, firstFreeIcon, historyLine } from "../../lib/profiles/editorRules";
import { HISTORY_PROBLEM } from "../../lib/profiles/controller";
import { claimOutcome, updateProblem } from "../../lib/profiles/editorSave";
import { iconNamed, PROFILE_ICONS, type ProfileIconName } from "../../lib/profiles/iconNames";
import { jpegFromFile } from "../../lib/profiles/photo";
import { isKidsProfile, type Profile } from "../../lib/profiles/profileFile";
import { useProfiles } from "../../state/profiles";
import { ConfirmDialog, Dialog } from "../files/Dialog";
import { PhotoIcon, TrashIcon } from "../Icons";
import { Avatar } from "./Avatar";
import { ICON_LABELS } from "./profileIcons";
import "../../styles/settings.css";

const PREVIEW = 120;
const ICON_SIZE = 56;
const PHOTO_PROBLEM = "Couldn't open that photo. Try another one.";

/** `onTookHistory`: a new profile took this browser's history (whoever added it is the one watching: the caller
 * picks it). */
export function ProfileEditor({ profile, onClose, onTookHistory }: { profile?: Profile; onClose: () => void; onTookHistory?: (id: string) => void }) {
  const { controller, snapshot, unclaimed } = useProfiles();
  // The latest copy (a read or a save may have changed it since the editor opened).
  const current = profile ? snapshot.all.find((p) => p.id === profile.id) ?? profile : undefined;
  const [name, setName] = useState(profile?.name ?? "");
  const [icon, setIcon] = useState<ProfileIconName>(() => (profile ? iconNamed(profile.picture.icon) : firstFreeIcon(snapshot.all.map((p) => p.picture.icon))));
  /** The photo chosen here (undefined: removed), once `photoChanged`; until then the profile's own shows. */
  const [newPhoto, setNewPhoto] = useState<Blob>();
  const [photoChanged, setPhotoChanged] = useState(false);
  const [newPhotoAt, setNewPhotoAt] = useState(0);
  const [loadingPhoto, setLoadingPhoto] = useState(false);
  const [photoProblem, setPhotoProblem] = useState<string>();
  /** A new profile's empty name isn't called a problem before anything was typed. */
  const [nameEdited, setNameEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** "Start with this browser's watch history" (off: it goes into the main profile at the first pick). */
  const [takesHistory, setTakesHistory] = useState(false);
  /** Added, but the history couldn't be moved to it: Save tries that again (the profile isn't added twice). */
  const [addedID, setAddedID] = useState<string>();
  const [historyProblem, setHistoryProblem] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const fileInput = useRef<HTMLInputElement>(null);
  const nameID = useId();
  const nameProblemID = useId();
  const historyID = useId();

  const nameProblem = controller?.nameProblem(name, current?.id ?? addedID);
  const showsNameProblem = nameProblem !== undefined && (nameEdited || current !== undefined);
  const shownPhoto = photoChanged ? newPhoto : current?.picture.photoAt !== undefined ? snapshot.photos.get(current.id) : undefined;
  const preview: Pick<Profile, "id" | "name" | "picture"> = {
    id: current?.id ?? "new", name,
    picture: shownPhoto ? { icon, photoAt: photoChanged ? newPhotoAt : current?.picture.photoAt } : { icon },
  };
  const main = snapshot.all.find((p) => p.isMain);
  const showsHistorySwitch = !current && (unclaimed || addedID !== undefined);
  const shownProblem = problem ?? snapshot.problem;

  async function choosePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Choosing the same photo again still counts.
    event.target.value = "";
    if (!file) return;
    setLoadingPhoto(true);
    setPhotoProblem(undefined);
    try {
      const jpeg = await jpegFromFile(file);
      if (!jpeg) {
        setPhotoProblem(PHOTO_PROBLEM);
        return;
      }
      setNewPhoto(jpeg);
      setNewPhotoAt(Date.now());
      setPhotoChanged(true);
    } finally {
      setLoadingPhoto(false);
    }
  }

  function removePhoto() {
    setNewPhoto(undefined);
    setPhotoChanged(true);
  }

  function pickIcon(choice: ProfileIconName) {
    setIcon(choice);
    // An icon replaces the photo.
    if (shownPhoto) removePhoto();
  }

  async function save(event?: FormEvent) {
    event?.preventDefault();
    if (!controller || nameProblem !== undefined || loadingPhoto || saving) return;
    setSaving(true);
    setProblem(undefined);
    setHistoryProblem(undefined);
    try {
      if (current) {
        const said = updateProblem(await controller.update(current.id, { name, icon, photo: photoChanged ? newPhoto ?? null : undefined }));
        if (said) setProblem(said);
        else onClose();
        return;
      }
      if (addedID !== undefined) {
        // Picked only once it really has the history; otherwise the editor stays, and Save tries again (unless
        // nothing is held any more: it went elsewhere meanwhile).
        const claimed = await controller.claimHistory(addedID);
        const outcome = claimOutcome({ claimed, stillHeld: controller.hasUnclaimedHistory() });
        if (outcome.done) finishAdding(addedID, outcome.tookHistory);
        else setHistoryProblem(outcome.problem);
        return;
      }
      const takes = unclaimed && takesHistory;
      const added = await controller.add({ name, icon, takeHistory: takes, photo: newPhoto });
      if (added.id === undefined) {
        setProblem(added.problem);
        return;
      }
      if (added.problem === HISTORY_PROBLEM) {
        setAddedID(added.id);
        setHistoryProblem(added.problem);
        return;
      }
      // Kept here even when put.io couldn't be reached (sent with the next read), as native.
      finishAdding(added.id, takes);
    } finally {
      setSaving(false);
    }
  }

  function finishAdding(id: string, tookHistory: boolean) {
    if (tookHistory && onTookHistory) onTookHistory(id);
    else onClose();
  }

  async function remove() {
    if (!controller || !current) return;
    setSaving(true);
    try {
      // The profile in use gives way to the main one (Who's watching? asks). False: put.io couldn't be reached (the
      // problem shows here).
      if (await controller.deleteProfile(current.id)) onClose();
      else setConfirmDelete(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
    <Dialog title={current ? "Edit Profile" : "Add Profile"} onClose={onClose} busy={saving} wide>
      <form className="profile-editor" onSubmit={(e) => void save(e)}>
        <div className="profile-editor-picture">
          <span className="profile-editor-preview">
            <Avatar profile={preview} photo={shownPhoto} size={PREVIEW} />
            {loadingPhoto && <span className="profile-tile-shade" aria-hidden="true"><span className="profile-spinner" /></span>}
          </span>
          <span className="visually-hidden" aria-live="polite">{shownPhoto ? "Picture: photo" : `Picture: ${ICON_LABELS[icon]}`}</span>
          <div className="actions profile-editor-photo-actions">
            <button type="button" className="pill pill-small" disabled={loadingPhoto || saving} onClick={() => fileInput.current?.click()}>
              <PhotoIcon />Choose Photo
            </button>
            {shownPhoto && (
              <button type="button" className="pill pill-small" disabled={loadingPhoto || saving} onClick={removePhoto}>
                <TrashIcon />Remove Photo
              </button>
            )}
          </div>
          <input ref={fileInput} type="file" accept="image/*" hidden tabIndex={-1} onChange={(e) => void choosePhoto(e)} />
          {photoProblem && <p className="error-text small profile-editor-note" role="alert">{photoProblem}</p>}
        </div>

        <div className="profile-editor-field">
          <label htmlFor={nameID} className="strong">Name</label>
          <input id={nameID} className="text-field" value={name} autoComplete="off" spellCheck={false} placeholder="Name"
            data-autofocus={current ? undefined : true} disabled={saving}
            aria-invalid={showsNameProblem || undefined} aria-describedby={showsNameProblem ? nameProblemID : undefined}
            onChange={(e) => { setName(e.target.value); setNameEdited(true); }} />
          <p id={nameProblemID} className="error-text small profile-editor-note" aria-live="polite">{showsNameProblem ? nameProblem : null}</p>
        </div>

        {showsHistorySwitch && (
          <div className="profile-editor-box">
            <div className="profile-editor-switch">
              <label htmlFor={historyID} className="strong">Start with this browser's watch history</label>
              <input id={historyID} type="checkbox" role="switch" className="switch" checked={takesHistory || addedID !== undefined}
                disabled={saving || addedID !== undefined} onChange={(e) => setTakesHistory(e.target.checked)} />
            </div>
            {main && <p className="muted small profile-editor-note">{historyLine(main.name)}</p>}
            {historyProblem && <p className="error-text small profile-editor-note" role="alert">{historyProblem}</p>}
          </div>
        )}

        <section className="profile-editor-icons" aria-labelledby={`${nameID}-icons`}>
          <h3 id={`${nameID}-icons`} className="profile-editor-heading">Or pick an icon</h3>
          <div className="profile-icon-grid">
            {PROFILE_ICONS.map((choice) => {
              // A photo is the picture while there is one: no icon is ringed then.
              const selected = choice === icon && !shownPhoto;
              return (
                <button key={choice} type="button" className={`profile-icon-choice${selected ? " profile-icon-selected" : ""}`}
                  aria-label={ICON_LABELS[choice]} aria-pressed={selected} disabled={saving} onClick={() => pickIcon(choice)}>
                  <Avatar profile={{ id: choice, name: "", picture: { icon: choice } }} size={ICON_SIZE} />
                </button>
              );
            })}
          </div>
        </section>

        {current && !current.isMain && (
          <button type="button" className="pill pill-danger profile-editor-delete" disabled={saving} onClick={() => setConfirmDelete(true)}>Delete Profile</button>
        )}
        {shownProblem && <p className="error-text small profile-editor-note" role="alert">{shownProblem}</p>}

        <div className="actions profile-editor-buttons">
          <button type="submit" className="pill pill-primary" disabled={!controller || nameProblem !== undefined || loadingPhoto || saving}>Save</button>
          <button type="button" className="pill" disabled={saving} onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Dialog>
    {confirmDelete && current && (
      <ConfirmDialog title={`Delete ${current.name}?`} confirm="Delete Profile" busy={saving}
        message={deleteMessage({ isKids: isKidsProfile(current), otherKids: snapshot.all.some((p) => p.id !== current.id && isKidsProfile(p)) })}
        onConfirm={() => void remove()} onClose={() => setConfirmDelete(false)} />
    )}
    </>
  );
}
