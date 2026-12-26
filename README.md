# Harper Local (unofficial)

A locked-down build of the [Harper](https://github.com/Automattic/harper) grammar checker for Obsidian. It is made for
people who keep their plugin folders read-only and want web access blocked in the plugin's own code.

This is an unofficial modification. It is not affiliated with or endorsed by Automattic or the Harper project. Harper
is already offline and private, and most people should use the
[official plugin](https://github.com/Automattic/harper-obsidian-plugin). Please don't report problems with this build
to the Harper project.

## Why it exists

Harper saves its settings each time it starts. If its plugin folder is read-only, that save fails before checking is
turned on, and words added to the dictionary are forgotten on restart. This build works without writing to its folder.
It also adds a safety net against network access.

## What changed

`build.py` patches Harper's released `main.js`. The grammar engine (WebAssembly) is left byte-for-byte unchanged.

| Area | Harper 3.4.0 | This build |
|---|---|---|
| Saving | Writes to the plugin folder at startup and on changes | Never writes to the plugin folder |
| Dictionary | Stored in the plugin's `data.json` | Stored in the vault note `Harper Dictionary.md`, one word per line; any other line is ignored |
| Network | Standard loader that can accept any address | `fetch` accepts only the built-in engine; other network APIs are blocked in the worker and in the plugin's own page code |
| Suggestion text | Sanitized HTML | Rebuilt with basic formatting tags only and no attributes |
| Skipped files | Glob patterns | Plain folder paths |
| Turning it off | The background worker keeps running | The worker is stopped |
| Outdated suggestions | Can replace text that has since changed | Not applied if the text has changed |
| "Ignore all errors" | Also runs on skipped files | Refuses skipped files |
| Sidebar | Included | Removed; results are also no longer broadcast to other plugins |
| Defaults | Checks right away, all standard rules | Waits 750 ms after typing; 22 style and formatting rules are off |

Changes made on the settings page, and ignored suggestions, last until Obsidian restarts. For lasting
settings, copy `src/data.json` to `settings.local.json` in the main folder and edit it before you build. Dialects: 0 US, 1 British, 2 Australian, 3 Canadian, 4 Indian.

## Build

You need Python 3.9 or later and nothing else. Download the official Harper release, then build:

```bash
mkdir -p upstream
curl -L -o upstream/main.js https://github.com/Automattic/harper-obsidian-plugin/releases/download/3.4.0/main.js
python3 -I build.py
```

The script itself uses no network and never runs the plugin. It stops if:
- the download is not the exact file that was reviewed (SHA-256 `d9e07fdd73ecf86fe39333589d4897582de581e295db53b8834f63665b46e082`)
- the grammar engine differs
- any patch does not match exactly once
- the amount of network-capable code differs from the reviewed release

The plugin is written to `dist/harper-local/`.

## Install and lock (macOS)

Back up your vault and quit Obsidian first. Set `VAULT` to your own vault:

```bash
VAULT="/path/to/your vault"
DEST="$VAULT/.obsidian/plugins/harper-local"

sudo cp -R dist/harper-local "$DEST" &&
sudo chown -R root:wheel "$DEST" &&
sudo chmod -R a=rX "$DEST"
```

Then turn on **Harper Local** in Settings → Community plugins. On Linux, use `root:root`. Locking is optional.

To update or change settings, quit Obsidian, remove the `harper-local` plugin folder, and install again. Your saved
words are kept, because they are in your vault.

## Limits

- **The network guard is a safety net, not a sandbox.** It cannot block dynamic `import()`, or `window.fetch` on the
  page. For a firm guarantee, use a firewall or another control outside Obsidian.
- **A read-only folder does not restrict a running plugin.** It only protects the plugin's files. If the `.obsidian`
  folder around it is writable, the whole plugins folder could still be swapped.
- **It is pinned to Harper 3.4.0.** Later fixes are not included, and a newer release needs a fresh review.
- Single words inside code blocks in the dictionary note count as words.
- Desktop only.

## Testing

Tests ran in Chromium on Linux, with no network route and with stand-ins for Obsidian's and CodeMirror's APIs.

- **Harper 3.4.0, unmodified:** no connection attempts seen during use and about 5 minutes idle.
- **Earlier builds of this project:** no connection attempts seen, including about 5 minutes idle on the first build.
  Hostile HTML and dictionary notes were also tried. Bugs found along the way were fixed.
- **The current build:** includes later fixes to starting, stopping and dictionary handling that have not been through
  those tests. It has had brief everyday use in Obsidian on macOS.

This is not a professional security audit, and tests cannot show that no bugs remain. The code and the reviews were
done largely with AI assistance. Read the source before you rely on it: everything added is in `src/` and `build.py`.

## License

[Apache License 2.0](LICENSE), the same as Harper. See [NOTICE](NOTICE).
