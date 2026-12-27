// Shared in-memory cache & invalidation version for settings and playlist exports

let playlistVersion = 1;
let settingsCache = null;

export function getPlaylistVersion() {
  return playlistVersion;
}

export function bumpPlaylistVersion() {
  playlistVersion += 1;
  settingsCache = null;
}

export function getCachedSettings(loadFn) {
  if (settingsCache) return settingsCache;
  settingsCache = loadFn();
  return settingsCache;
}

export default {
  getPlaylistVersion,
  bumpPlaylistVersion,
  getCachedSettings
};
