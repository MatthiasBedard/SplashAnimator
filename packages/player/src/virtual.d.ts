/** The player's parts for publishing (see player-plugin.ts). */
declare module 'virtual:splash-player' {
  const parts: import('../player-plugin').PlayerParts;
  export default parts;
}
/** Declarations of the player's API for the script editor. */
declare module 'virtual:splash-player-types' {
  const types: import('../player-plugin').PlayerTypes;
  export default types;
}
