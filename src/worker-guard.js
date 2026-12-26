/* The worker belongs only to Harper, so its globals are replaced for good.
 * Overrides every copy on the prototype chain. Any failure stops the worker. */
(() => {
  const scope = globalThis;
  const lock = (name, value) => {
    for (let o = scope; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
      if (o === scope || Object.prototype.hasOwnProperty.call(o, name)) {
        Object.defineProperty(o, name, { value, writable: false, configurable: false, enumerable: false });
      }
    }
  };
  // The plugin's first message carries the engine address. This listener is registered
  // before Harper's own, runs once, and nothing can change the address afterwards.
  let engine = null;
  scope.addEventListener("message", (event) => { engine = event.data[0]; }, { once: true });
  const safeFetch = harperLocalGuardedFetch(scope, () => engine);
  for (const name of harperLocalBlocked.concat(["Worker", "require"])) lock(name, harperLocalDeny(name));
  lock("fetch", safeFetch);
})();
