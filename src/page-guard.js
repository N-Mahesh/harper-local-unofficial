/* On the page, these names are replaced only inside this plugin's own code.
 * Obsidian and other plugins keep their normal versions. */
// harperLocalEngine is the engine constant, defined by the build further down.
const fetch = harperLocalGuardedFetch(globalThis, () => harperLocalEngine);
const [XMLHttpRequest, WebSocket, WebSocketStream, EventSource, WebTransport, RTCPeerConnection,
  webkitRTCPeerConnection, SharedWorker, importScripts, fetchLater, FontFace, caches, Cache,
  CacheStorage, Notification] = harperLocalBlocked.map(harperLocalDeny);
