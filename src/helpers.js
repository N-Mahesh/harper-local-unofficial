/* Harper Local helpers: settings, dictionary note, folder skipping, safe HTML. */
const HarperLocal = (() => {
  const obsidian = require("obsidian");

  const NOTE = "Harper Dictionary.md";
  const HEADER = "One word per line. Any line that is not a single word is ignored.\n\n";
  const MAX_NOTE_BYTES = 256 * 1024;
  const MAX_WORDS = 5000;
  const MAX_WORD_LENGTH = 64;
  // Letters, with single apostrophes or hyphens between them, and nothing invisible.
  const WORD = /^\p{L}[\p{L}\p{M}]*(?:['\u2019-]\p{L}[\p{L}\p{M}]*)*$/u;
  const INVISIBLE = /\p{Default_Ignorable_Code_Point}/u;

  const notify = (message) => new obsidian.Notice("Harper: " + message);

  const cleanWord = (text) => {
    if (typeof text !== "string" || text.length > MAX_WORD_LENGTH * 2) return null;
    const word = text.trim().normalize("NFC");
    return word.length <= MAX_WORD_LENGTH && WORD.test(word) && !INVISIBLE.test(word) ? word : null;
  };

  const parseWords = (text) => {
    const found = new Set();
    for (const line of text.split(/\r?\n/)) {
      const word = cleanWord(line);
      if (word !== null) found.add(word);
      if (found.size >= MAX_WORDS) break;
    }
    return [...found].sort();
  };

  // Each time the plugin is turned on it gets its own session:
  //   closed: set when the plugin is turned off
  //   words:  the dictionary in use; the only source the engine is given
  //   queue:  dictionary jobs, run one at a time so they cannot race each other
  // The worker is ended directly, so this works even if it is busy or stuck.
  const start = (plugin) => {
    const session = { closed: false, words: [], queue: Promise.resolve() };
    plugin.harperSession = session;
    plugin.register(() => {
      session.closed = true;
      const linter = plugin.state && plugin.state.getLinter();
      if (!linter) return;
      if (linter.worker) {
        linter.disposed = true;
        linter.requestQueue = [];
        linter.worker.terminate();
      } else {
        linter.dispose().catch((error) => console.warn("Harper Local could not close the engine.", error));
      }
    });
  };

  // Returns [] when there is no note, and null when it cannot be used,
  // so that a failed read never wipes the dictionary in use.
  const readWords = async (app, session) => {
    try {
      const file = app.vault.getFileByPath(NOTE);
      if (!file) return [];
      const text = file.stat.size > MAX_NOTE_BYTES ? null : await app.vault.read(file);
      if (session.closed) return null;
      if (text === null || text.length > MAX_NOTE_BYTES) {
        notify("the dictionary note is too large, so changes to it were not loaded.");
        return null;
      }
      const found = parseWords(text);
      if (found.length >= MAX_WORDS) notify("the dictionary is full. Only the first " + MAX_WORDS + " words are used.");
      return found;
    } catch (error) {
      if (session.closed) return null;
      console.warn("Harper Local could not read the dictionary note.", error);
      notify("the dictionary note could not be read, so changes to it were not loaded.");
      return null;
    }
  };

  const saveWord = async (app, word) => {
    const file = app.vault.getFileByPath(NOTE);
    if (!file) {
      await app.vault.create(NOTE, HEADER + word + "\n");
      return;
    }
    if (file.stat.size > MAX_NOTE_BYTES) throw new Error("The dictionary note is full.");
    await app.vault.process(file, (text) => {
      const found = parseWords(text);
      if (found.includes(word)) return text;
      const next = text + (text === "" || text.endsWith("\n") ? "" : "\n") + word + "\n";
      if (found.length >= MAX_WORDS || new TextEncoder().encode(next).length > MAX_NOTE_BYTES) {
        throw new Error("The dictionary note is full.");
      }
      return next;
    });
  };

  // Called by Harper whenever it applies settings, in place of its own word list.
  const syncWords = async (state) => {
    const { session } = state;
    if (session.closed) throw new Error("Harper Local is turned off.");
    await state.harper.clearWords();
    if (session.words.length > 0) await state.harper.importWords(session.words);
  };

  const useWords = async (state, next) => {
    if (state.session.closed) return;
    state.session.words = next;
    await state.reinitialize();
  };

  const addOneWord = async (app, state, text) => {
    const word = cleanWord(text);
    if (word === null) {
      notify("only words made of letters, apostrophes and hyphens can be saved.");
      return;
    }
    try {
      await saveWord(app, word);
    } catch (error) {
      if (state.session.closed) return;
      console.warn("Harper Local could not save the word.", error);
      notify("the word could not be saved to the dictionary note.");
      return;
    }
    if (state.session.closed) return;
    const saved = await readWords(app, state.session);
    await useWords(state, saved === null ? [...new Set([...state.session.words, word])].sort() : saved);
  };

  // Used when "Add to dictionary" is clicked, and when the note changes.
  const enqueue = (session, job) => {
    session.queue = session.queue.then(() => (session.closed ? undefined : job())).catch((error) => {
      if (!session.closed) console.warn("Harper Local could not update the dictionary.", error);
    });
    return session.queue;
  };
  const addWord = (app, state, text) => enqueue(state.session, () => addOneWord(app, state, text));

  const watchWorker = (worker) => {
    worker.addEventListener("error", () => {
      notify("the grammar engine hit an error, so checking may be off. Try restarting Obsidian.");
    });
    return worker;
  };

  // Re-read the note when it changes, once edits settle.
  const watchNote = (plugin) => {
    const session = plugin.harperSession;
    if (session.closed) return;
    const { vault } = plugin.app;
    let timer = null;
    const refresh = async () => {
      const next = await readWords(plugin.app, session);
      if (next !== null && JSON.stringify(next) !== JSON.stringify(session.words)) await useWords(plugin.state, next);
    };
    const changed = (file, oldPath) => {
      if (file.path !== NOTE && oldPath !== NOTE) return;
      clearTimeout(timer);
      timer = setTimeout(() => enqueue(session, refresh), 1000);
    };
    for (const name of ["modify", "create", "delete", "rename"]) plugin.registerEvent(vault.on(name, changed));
    plugin.register(() => clearTimeout(timer));
  };

  // True when the underlined text is no longer what Harper checked.
  const isStale = (view, from, to, checked) => {
    if (view.state.doc.sliceString(from, to) === checked) return false;
    notify("that text has changed, so the suggestion was not applied.");
    return true;
  };

  // Build settings from data.json, accepting only known fields of the right type.
  const loadSettings = async (plugin) => {
    let data = null;
    try {
      data = await plugin.loadData();
    } catch (error) {
      console.warn("Harper Local could not read its settings, so defaults are used.", error);
    }
    if (data === null || typeof data !== "object") data = {};
    const flag = (value, fallback) => (typeof value === "boolean" ? value : fallback);
    const lintSettings = {};
    for (const [name, value] of Object.entries(data.lintSettings || {})) {
      if (/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(name) && typeof value === "boolean") lintSettings[name] = value;
    }
    const folders = (Array.isArray(data.skipFolders) ? data.skipFolders : [])
      .filter((path) => typeof path === "string" && path.trim() !== "" && path.length <= 500)
      .slice(0, 100)
      .map((path) => path.trim().replace(/^\/+|\/+$/g, ""))
      .filter((path) => path !== "");
    const saved = await readWords(plugin.app, plugin.harperSession);
    if (saved !== null) plugin.harperSession.words = saved;
    return {
      useWebWorker: flag(data.useWebWorker, true),
      lintEnabled: flag(data.lintEnabled, true),
      useWebStyleLints: flag(data.useWebStyleLints, false),
      dialect: Number.isInteger(data.dialect) && data.dialect >= 0 && data.dialect <= 4 ? data.dialect : 0,
      delay: Number.isInteger(data.delay) && data.delay >= 250 && data.delay <= 10000 ? data.delay : 750,
      lintSettings,
      ignoredGlobs: [...folders, NOTE],
    };
  };

  // Plain path comparison. No patterns.
  const isSkipped = (path, skip) => path === skip || path.startsWith(skip + "/");
  const isSkippedFile = (state, file) => (state.ignoredGlobs || []).some((skip) => isSkipped(file.path, skip));

  // Rebuild Harper's HTML from an allowlist of plain formatting tags, with no attributes.
  const ALLOWED = new Set(["p", "code", "pre", "strong", "em", "b", "i", "ul", "ol", "li", "br"]);
  const DROPPED = new Set(["script", "style", "template", "iframe", "object", "embed", "noscript",
    "svg", "math", "title", "textarea", "select", "audio", "video", "picture"]);
  const safeHtml = (html) => {
    const output = document.createDocumentFragment();
    const source = document.createElement("template"); // inert: nothing in it loads
    source.innerHTML = String(html).slice(0, 20000);
    const copy = (from, to, depth) => {
      if (depth > 20) return;
      for (const node of Array.from(from.childNodes)) {
        if (node.nodeType === 3) {
          to.appendChild(document.createTextNode(node.data));
        } else if (node.nodeType === 1 && !DROPPED.has(node.localName)) {
          let target = to;
          if (ALLOWED.has(node.localName)) target = to.appendChild(document.createElement(node.localName));
          copy(node, target, depth + 1);
        }
      }
    };
    copy(source.content, output, 0);
    return output;
  };

  return {
    addWord, isSkipped, isSkippedFile, isStale, loadSettings, notify, safeHtml, start, syncWords, watchNote, watchWorker,
  };
})();
