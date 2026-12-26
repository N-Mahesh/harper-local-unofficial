#!/usr/bin/env python3
"""Build Harper Local from the audited Harper 3.4.0 release.

Uses only the Python standard library and no network. It never runs the plugin.
Any mismatch stops the build before anything is written to dist/.
"""
import base64
import hashlib
import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "dist" / "harper-local"
MAIN_SHA = "d9e07fdd73ecf86fe39333589d4897582de581e295db53b8834f63665b46e082"
ENGINE_SHA = "d87ffd8fee13192f433d247c754117f85d8e7fef080fa995ec48bc690c435cd0"
ENGINE = re.compile(r"data:application/wasm;base64,([A-Za-z0-9+/=]{1000,})")


def fail(message):
    sys.exit("BUILD STOPPED: " + message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def src(name):
    return (ROOT / "src" / name).read_text(encoding="utf-8")


upstream = ROOT / "upstream" / "main.js"
if not upstream.is_file():
    fail("upstream/main.js is missing. See the README for the download command.")
raw = upstream.read_bytes()
if sha(raw) != MAIN_SHA:
    fail("upstream/main.js is not the audited file.")
code = raw.decode("utf-8")

# Set the engine aside so that edits and scans can only touch code.
engines = ENGINE.findall(code)
if len(engines) != 1:
    fail("expected exactly one embedded engine.")
engine = engines[0]
engine_bytes = base64.b64decode(engine, validate=True)
if sha(engine_bytes) != ENGINE_SHA:
    fail("the embedded engine is not the audited one.")
MARK = "@@HARPER_ENGINE@@"
if MARK in code:
    fail("marker already present.")
code = code.replace(engine, MARK)


def swap(label, old, new):
    global code
    count = code.count(old)
    if count != 1:
        fail(f"{label}: expected 1 match, found {count}.")
    code = code.replace(old, new)


def cut_between(label, start, end, new):
    """Replace from start up to (not including) end."""
    global code
    if code.count(start) != 1 or code.count(end) != 1 or code.index(start) > code.index(end):
        fail(f"{label}: anchors not found exactly once, in order.")
    a, b = code.index(start), code.index(end)
    if b - a > 1500:
        fail(f"{label}: section is larger than expected.")
    code = code[:a] + new + code[b:]


guard = src("guard.js")
worker_code = guard + src("worker-guard.js")
page_code = guard + src("page-guard.js") + src("helpers.js")
if any(token in worker_code for token in ("`", "\\", "${")):
    fail("the worker guard contains characters that are unsafe in a template string.")

# 1. Guard
swap("page guard and helpers", '"use strict";var zC=', '"use strict";\n' + page_code + "var zC=")
swap("worker guard", "eg=`// \\\\0rolldown/runtime.js\n", "eg=`" + worker_code + "// \\\\0rolldown/runtime.js\n")
swap("engine constant", f'var bI=rg.create("data:application/wasm;base64,{MARK}","slim");',
     f'const harperLocalEngine="data:application/wasm;base64,{MARK}";var bI=rg.create(harperLocalEngine,"slim");')
swap("worker errors", "this.worker=new VQ,", "this.worker=HarperLocal.watchWorker(new VQ),")
# 2. Never write to the locked plugin folder
swap("saving off", "new kD(A=>this.saveData(A),", "new kD(()=>Promise.resolve(),")
# 3. Settings and dictionary note
swap("load settings", "const g=yield this.loadData();", "const g=yield HarperLocal.loadSettings(this);")
swap("watch note", "yield this.reloadSettingsFromDisk(),this.setupStatusBar()",
     "yield this.reloadSettingsFromDisk(),this.setupStatusBar(),HarperLocal.watchNote(this)")
swap("app reference", "this.state=new kD(", "this.state=new kD(this.app,this.harperSession,")
swap("state constructor", "class kD{constructor(A,g,C){", "class kD{constructor(app,session,A,g,C){this.app=app;this.session=session;")
swap("add word", "this.harper.importWords([o]),this.reinitialize()", "HarperLocal.addWord(this.app,this,o)")
swap("dictionary source",
     "A.userDictionary!=null&&(yield this.harper.clearWords(),A.userDictionary.length>0&&(yield this.harper.importWords(A.userDictionary))),",
     "yield HarperLocal.syncWords(this),")
swap("start and stop", 'U.addIcon("harper-logo",UI),this.app.workspace.onLayoutReady(()=>c(this,null,function*(){',
     'HarperLocal.start(this),U.addIcon("harper-logo",UI),this.app.workspace.onLayoutReady(()=>c(this,null,function*(){'
     'if(this.harperSession.closed)return;')
# 4. Folder skipping without patterns
swap("skip folders", "if(V(D,G))return[]", "if(HarperLocal.isSkipped(D,G))return[]")
swap("ignore-all skips folders", "const g=this.app.workspace.getActiveFile();if(g!=null){",
     'const g=this.app.workspace.getActiveFile();if(g!=null&&HarperLocal.isSkippedFile(A,g))'
     'HarperLocal.notify("this file is skipped.");else if(g!=null){')
swap("stale suggestions", "apply:(y,R,Y)=>{if(o.kind()===iA.Remove)",
     "apply:(y,R,Y)=>{if(HarperLocal.isStale(y,R,Y,C.slice(G.start,G.end)))return;if(o.kind()===iA.Remove)")
# 5. Formatting-only HTML
swap("suggestion HTML",
     'const y=document.createElement("template");return y.innerHTML=D.message_html(),y.content',
     "return HarperLocal.safeHtml(D.message_html())")
swap("rule HTML",
     'const y=document.createElement("template");y.innerHTML=E,i.appendChild(y.content)',
     "i.appendChild(HarperLocal.safeHtml(E))")
# 6. No sidebar, and no broadcasting of results to other plugins
swap("sidebar view", 'this.registerView("harper-sidebar-view",A=>new Ci(A,this)),', "")
swap("sidebar command",
     'this.addCommand({id:"harper-toggle-sidebar",name:"Toggle spellcheck sidebar",callback:()=>{this.toggleSidebar()}}),', "")
swap("broadcast", 'window.app&&window.app.workspace.trigger("harper:lint-updated",Q,this.view),', "")
# 7. Settings page: remove boxes that would not be kept, and say so
cut_between("settings page", 'new U.Setting(g).setName("Personal Dictionary")', 'new U.Setting(g).setName("Delay")',
            'new U.Setting(g).setName("Harper Local").setDesc("Changes on this page last until Obsidian restarts. '
            'Saved words are kept in the note Harper Dictionary.md. Lasting settings and skipped folders are in the '
            'plugin\'s locked data.json."),')

# Scan everything except our own reviewed files. Counts must equal the audited release.
scan = code
for own in (page_code, worker_code):
    if scan.count(own) != 1:
        fail("our own code is not present exactly once.")
    scan = scan.replace(own, "")
EXPECTED = {
    r"\bfetch\s*\(": 4, r"\bimport\s*\(": 1, r"\bnew\s+Worker\b": 2, r"\brequire\s*\(": 3,
    r"\bXMLHttpRequest\b": 0, r"\bWebSocket": 0, r"\bEventSource\b": 0, r"\bsendBeacon\b": 0,
    r"\bRTCPeerConnection\b": 0, r"\bWebTransport\b": 0, r"\bimportScripts\b": 0, r"\bSharedWorker\b": 0,
    r"\bserviceWorker\b": 0, r"\brequestUrl\b": 0, r"\bchild_process\b": 0, r"\bipcRenderer\b": 0,
    r"\bwindow\s*\.\s*open\b": 0, r"\beval\s*\(": 0, r"\bnew\s+Function\b": 0,
    # four debug labels, plus one constant Function("return this")
    r"\bFunction\s*\(": 5, r"\bFunction\s*\(\s*[\"']": 1,
    r"\bsaveData\s*\(": 1, r"\bloadData\s*\(": 0, r"\bV\(D,G\)": 0, r"\bFontFace\b": 0,
    r"\bnew\s+Image\b": 0, r"\bmessage_html\(\)\)": 1, r"\bharper:lint-updated\b": 1,
}
for pattern, expected in EXPECTED.items():
    found = len(re.findall(pattern, scan))
    if found != expected:
        fail(f"scan: {pattern} appears {found} times, expected {expected}.")

# Your own settings, if present, are used instead of the example ones. Git ignores that file.
local = ROOT / "settings.local.json"
settings_text = local.read_text(encoding="utf-8") if local.is_file() else src("data.json")
settings = json.loads(settings_text)
for name in settings["lintSettings"]:
    if name.encode() not in engine_bytes:
        fail(f"rule {name} does not exist in the engine.")
manifest = json.loads(src("manifest.json"))
if manifest["id"] != OUT.name:
    fail("manifest id and folder name differ.")

final = code.replace(MARK, engine)
if ENGINE.findall(final) != [engine]:
    fail("the engine changed during the build.")

if OUT.exists():
    shutil.rmtree(OUT)
OUT.mkdir(parents=True)
(OUT / "main.js").write_bytes(final.encode("utf-8"))
(OUT / "manifest.json").write_text(src("manifest.json"), encoding="utf-8")
(OUT / "data.json").write_text(settings_text, encoding="utf-8")
sums = "".join(f"{sha((OUT / n).read_bytes())}  {n}\n" for n in ("main.js", "manifest.json", "data.json"))
(ROOT / "dist" / "SHA256SUMS").write_text(sums)
print("Built", OUT)
print("Engine unchanged:", sha(base64.b64decode(ENGINE.findall(final)[0])) == ENGINE_SHA)
print(sums, end="")
