/** The Library grid's heading: put.io's name while it's the one library. With media servers (or without put.io) there
 * is none, as native's Library (the page's own title and the filter). */
export const gridHeading = (g: { putio: boolean; mediaServers: boolean }): string | undefined =>
  g.putio && !g.mediaServers ? "In your put.io" : undefined;
