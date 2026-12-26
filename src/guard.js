/* Harper Local guard. Used twice: on the page and at the top of the worker.
 * Only the exact engine embedded in the plugin may be fetched.
 * Keep this file free of backticks, backslashes and dollar-brace sequences:
 * the build pastes it into a template string. */
const harperLocalBlocked = ["XMLHttpRequest", "WebSocket", "WebSocketStream", "EventSource",
  "WebTransport", "RTCPeerConnection", "webkitRTCPeerConnection", "SharedWorker",
  "importScripts", "fetchLater", "FontFace", "caches", "Cache", "CacheStorage", "Notification"];
const harperLocalGuardedFetch = (scope, engineAddress) => {
  const realFetch = scope.fetch.bind(scope);
  return function fetch(address, options) {
    if (typeof address !== "string" || !address.startsWith("data:application/wasm;base64,") ||
        address !== engineAddress()) {
      return Promise.reject(new Error("Harper Local blocked a fetch that was not the built-in engine."));
    }
    return realFetch(address);
  };
};
const harperLocalDeny = (name) => function () {
  throw new Error("Harper Local blocked " + name + ".");
};
