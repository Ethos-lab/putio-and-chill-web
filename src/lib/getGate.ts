/** Whether Get can work now (native AppModel.canGet): put.io is signed in, search-sources.json was read from it and
 * at least one source in it is on; never for a Kids profile. Every Get entry point is hidden while it's closed. */
export interface GateInputs { putio: boolean; kids: boolean; providers: number }
export const getGateOpen = (g: GateInputs): boolean => g.putio && !g.kids && g.providers > 0;
