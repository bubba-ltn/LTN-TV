// What differs between the Windows app and the browser version. These are the app's values; the web build ships src/web/platform.js in this file's place.
// Loaded before every other player script.
const PLATFORM = {
  web: false,
  autoStart: true,       // the splash tunes in by itself
  ownLists: true,        // lists and live status may be read by this PC when the shared feed has none
  spotify: true,         // the Spotify playlists page on LTN NEWS
  controls: 0, fs: 0,    // YouTube player parameters
  embedExtra: "",
  reloadStuck: true,     // load again a player that never starts
  twitchScript: true,    // Twitch's player library, for volume, quality and end-of-stream
  twitchParent: "localhost", // the host the app serves its page from (local-server.js)
  twitchRoom: () => true,    // is there room for Twitch's smallest player (400 x 300)?
};
