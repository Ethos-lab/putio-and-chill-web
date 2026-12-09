/** The player on a page load straight into /play/:id. The controller never asks Who's watching? while a video plays
 * (its plays would land in whoever was picked next), so the player mustn't start before it's known whether a pick is
 * needed: until the first start is over, or the browser's copies already show the pick made here (a reload while
 * watching). A pick needed → Who's watching? shows instead, and the video opens after the pick. */
export function playerMayOpen(view: { ready: boolean; needsPicker: boolean; profiles: number }): boolean {
  if (view.needsPicker) return false;
  return view.ready || view.profiles > 0;
}
