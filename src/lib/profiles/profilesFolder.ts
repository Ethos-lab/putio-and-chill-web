/** The name of put.io's profiles folder, apart from `ProfileStore` so the library can leave the folder out without
 * the first page load carrying the profile code. */
export const PROFILES_FOLDER = "Putio & Chill Profiles";

/** Whether a folder name is the profiles folder (ignoring case). */
export const isProfilesFolder = (name: string): boolean => name.toLowerCase() === PROFILES_FOLDER.toLowerCase();
