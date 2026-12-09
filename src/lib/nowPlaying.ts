/** The file the player has open now, so Keep one version never deletes what's playing. */
let playing: number | undefined;

export const playingFileID = (): number | undefined => playing;

/** The player opened `fileID`; the returned function says it closed (an effect's cleanup). */
export function notePlaying(fileID: number): () => void {
  playing = fileID;
  return () => { if (playing === fileID) playing = undefined; };
}
