#!/usr/bin/env python3
"""Copy the scripts for the phone. Their JSON events go to a log file, not to the screen.

Usage: python3 package_scripts.py <output folder>

The change is in the script text, so it does not depend on the imported project.
The repository scripts keep flash(), because the harness tests read the events there.
"""
import pathlib
import sys

LOG_FILE = "Tasker/Tesla/Data/TDS_Log.txt"
CALL = "flash(JSON.stringify("
HELPER = """// Added by package_scripts.py: log each event to a file and show only errors.
function tdsLogEvent(text) {
    try { writeFile('LOG_FILE', text + '\\n', true); } catch (e) { }
    var entry = JSON.parse(text);
    if (/^(error|critical|fatal)$/i.test(entry.severity)) flash('Tesla error: ' + entry.component + ' ' + entry.code);
}
""".replace("LOG_FILE", LOG_FILE)
# The first script of a sync keeps the log small.
TRIM = """try { if ((readFile('LOG_FILE') || '').length > 500000) writeFile('LOG_FILE', '', false); } catch (e) { }
""".replace("LOG_FILE", LOG_FILE)

out = pathlib.Path(sys.argv[1])
for src in sorted(pathlib.Path(__file__).resolve().parent.parent.glob("*.js")):
    text = src.read_text(encoding="utf-8")
    if CALL in text:
        text = HELPER + (TRIM if src.name == "Alpha.js" else "") + text.replace(CALL, "tdsLogEvent(JSON.stringify(")
    (out / src.name).write_text(text, encoding="utf-8")
