#!/usr/bin/env python3
"""Build an importable Tasker project from a device export and the current scripts' wiring.

Usage: python3 build_project.py <export.prj.xml> <output.prj.xml>

The export supplies the profiles, plugin settings and personal values. This
file supplies the task wiring that TASKER_PLANNING_TASK.md describes. The
export and the output hold personal data, so never commit them.
"""
import copy
import re
import sys
import xml.etree.ElementTree as ET

SCRIPTS = "Tasker/Tesla/Scripts/"
PAYLOAD_FILE = "Tasker/Tesla/Data/temp_payload.json"
LOG_FILE = "Tasker/Tesla/Data/TDS_Log.txt"
APPLY = "TDS_Apply_Command"
APPLY_ID = "61"
RETIRED = {"42": "Proc_Cluster_Route", "54": "Proc_Evaluate_Block"}
# Menu_Options.js selects the labels that the menu shows.
MENU = [
    ("⏱️ Depart Now", "TDS_Depart"),
    ("🛑 Log a stop", "TDS_Ad-Hoc"),
    ("⏳ Delay", "TDS_Delay"),
    ("🚗 Drive Instead", "TDS_Drive"),
    ("↩️ Undo Drive", "TDS_Drive"),
    ("🏠 Add Pitstop", "TDS_Pitstop"),
    ("📍 Find Car", "TDS_Find"),
    ("🧭 Route to Base", "TDS_Return_Base"),
    ("🏡 Route Home", "TDS_Return_Home"),
    ("🔄 Sync", "TDS_Sync"),
]
MATCH, NOT_MATCH, IS_SET, NOT_SET = "2", "3", "12", "13"


# --- action constructors ----------------------------------------------------

def action(code, args, cond=None, label=None):
    a = ET.Element("Action", {"sr": "act0", "ve": "7"})
    ET.SubElement(a, "code").text = str(code)
    if label:
        ET.SubElement(a, "label").text = label
    for name in sorted(args):
        v = args[name]
        if isinstance(v, int):
            ET.SubElement(a, "Int", {"sr": name, "val": str(v)})
        elif isinstance(v, tuple):  # an Int field that holds an expression
            ET.SubElement(ET.SubElement(a, "Int", {"sr": name}), "var").text = v[0]
        else:
            ET.SubElement(a, "Str", {"sr": name, "ve": "3"}).text = v or None
    if cond:
        a.append(conditions(cond))
    return a


def conditions(cond):
    """cond is (lhs, op, rhs) or a list of them, joined with And."""
    items = cond if isinstance(cond, list) else [cond]
    c = ET.Element("ConditionList", {"sr": "if"})
    for i in range(len(items) - 1):
        ET.SubElement(c, "bool%d" % i).text = "And"
    for i, (lhs, op, rhs) in enumerate(items):
        e = ET.SubElement(c, "Condition", {"sr": "c%d" % i, "ve": "3"})
        ET.SubElement(e, "lhs").text = lhs
        ET.SubElement(e, "op").text = op
        ET.SubElement(e, "rhs").text = rhs or None
    return c


# Tasker imports each task variable as a JavaScript variable. When the script ends
# it exports them again, so an imported variable keeps its old value after a plain
# setLocal(). SET_BOTH updates the two copies. It is the setLocal of all generated code.
# The imported variables and the Tasker functions (global, readFile) are in the scope of
# the script, not on the page object: only a direct eval reaches them.
# Tasker imports numbered variables as one array: par1 and par2 are par[0] and par[1].
SET_BOTH = r"""
var putBoth = function (putName, putValue) {
    setLocal(putName, putValue);
    if (eval('typeof ' + putName) === 'string') eval(putName + ' = String(putValue)');
    var item = /^([a-z][a-z0-9_]*?)([1-9][0-9]*)$/.exec(putName);
    if (item && eval('typeof ' + item[1]) === 'object' && eval(item[1])) eval(item[1])[item[2] - 1] = String(putValue);
};
"""


# The scripts flash each event as JSON. Keep those in a log file, and show only the
# errors, as one short line. Other messages are for the user, so they stay.
QUIET_FLASH = r"""
var quietFlash = function (text) {
    var entry = null;
    if (String(text).charAt(0) === '{') { try { entry = JSON.parse(text); } catch (e) { entry = null; } }
    if (!entry || !entry.code) { flash(text); return; }
    try { writeFile('LOG_FILE', text + '\n', true); } catch (e) { flash('Tesla: cannot write the log'); }
    if (/^(error|critical|fatal)$/i.test(entry.severity)) flash('Tesla error: ' + entry.component + ' ' + entry.code);
};
"""


def script(name, **kw):
    # A script file runs in a function, so its setLocal and flash are the ones above
    # and its top-level names do not reach the task.
    return jslet(QUIET_FLASH.replace("LOG_FILE", LOG_FILE) + """
(function (flash) {
var scriptSource = readFile('%s');
if (!scriptSource) flash('Tesla: missing script %s');
else eval(scriptSource);
})(quietFlash);
""".replace("%s", SCRIPTS + name), **kw)


# Log lines with the time of each part of a sync, to find the slow parts.
MARK = """var MARK = function (code) {
    try { writeFile('LOG_FILE', JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), component: 'Tasker', severity: 'info', code: code }) + '\\n', true); } catch (e) { }
};
""".replace("LOG_FILE", LOG_FILE)


def jslet(code, **kw):
    if "MARK(" in code:
        code = MARK + code
    code = "%s(function (setLocal) {\n%s\n})(putBoth);" % (SET_BOTH, code.strip())
    # Tasker expands %names inside inline code, so inline code must not hold any.
    assert "%" not in code, code
    # The outer function stops the export of top-level var names: an exported "r"
    # replaced the loop variable %r.
    body = "(function () {\n" + code.strip() + "\n})();"
    return action(129, {"arg0": body, "arg1": "", "arg2": 1, "arg3": 45}, **kw)


def if_(*cond):
    return action(37, {}, cond=list(cond))


def elif_(*cond):
    return action(43, {}, cond=list(cond))


def endif():
    return action(38, {})


def for_(var, items):
    return action(39, {"arg0": var, "arg1": items, "arg2": 1})


def endfor():
    return action(40, {})


def setv(name, value, maths=0, **kw):
    return action(547, {"arg0": name, "arg1": value, "arg2": 0, "arg3": maths, "arg4": 0, "arg5": 3, "arg6": 1}, **kw)


def clear(name, pattern=0, **kw):
    return action(549, {"arg0": name, "arg1": pattern, "arg2": pattern, "arg3": 0}, **kw)


def split(name, sep):
    return action(590, {"arg0": name, "arg1": sep, "arg2": 0, "arg3": 0})


def goto(label, **kw):
    return action(135, {"arg0": 1, "arg1": 1, "arg2": label}, **kw)


def ret(value, **kw):
    return action(126, {"arg0": value, "arg1": 1, "arg2": 0, "arg3": 0, "arg4": ""}, **kw)


def stop(**kw):
    return action(137, {"arg0": 0, "arg1": ""}, **kw)


def flash(text):
    return action(548, {"arg0": text, "arg1": 0, "arg2": 0, "arg3": "", "arg4": "", "arg5": "", "arg6": "", "arg7": "",
                        "arg8": "", "arg9": 1, "arg10": "", "arg11": 1, "arg12": 0, "arg13": "", "arg14": 0, "arg15": ""})


def show_scene(layout):
    """Show Scene v2 (Tasker 6.7 or later) with a layout as JSON. An error does not stop the task: it sets %err."""
    args = {"arg%d" % i: "" for i in (2, 3, 4, 5, 6, 7, 9, 10, 11, 15)}
    args.update({"arg1": layout, "arg8": 1, "arg12": 0, "arg13": 0, "arg14": 0, "arg16": 1})
    a = action(479, args)
    se = ET.Element("se")
    se.text = "false"
    a.insert(1, se)
    bundle = ET.Element("Bundle", {"sr": "arg0"})
    values = ET.SubElement(bundle, "Vals", {"sr": "val"})
    name = "net.dinglisch.android.tasker.RELEVANT_VARIABLES"
    ET.SubElement(values, name).text = '<StringArray sr=""/>'
    ET.SubElement(values, name + "-type").text = "[Ljava.lang.String;"
    a.insert(2, bundle)
    return a


def run(task, p1="", p2="", result="", wait=True, **kw):
    # A higher priority and a local result variable make the caller wait.
    return action(130, {"arg0": task, "arg1": ("%priority+1" if wait else "%priority",), "arg2": p1, "arg3": p2,
                        "arg4": result, "arg5": 0, "arg6": 0, "arg7": "", "arg8": 0, "arg9": 0, "arg10": 1}, **kw)


def apply_staged(p1="%par1", p2="%par2", **kw):
    return run(APPLY, p1, p2, "%apply_result", **kw)


def publish_staged():
    """Commit a staged publish candidate, then deliver the batch that the publisher stages."""
    return [if_(("%par1", MATCH, "{*")), script("Generation_Publisher.js"), apply_staged(), endif()]


# --- project access ---------------------------------------------------------

class Project:
    def __init__(self, path):
        self.root = ET.parse(path).getroot()
        self.tasks = {t.findtext("id"): t for t in self.root.findall("Task")}
        self.src = {k: self._actions(t) for k, t in self.tasks.items()}

    @staticmethod
    def _actions(task):
        return sorted(task.findall("Action"), key=lambda a: int(a.get("sr")[3:]))

    def take(self, task_id, index, code, **replace):
        """Copy an exported action. The code check stops a changed export from being miswired."""
        a = copy.deepcopy(self.src[task_id][index])
        found = a.findtext("code")
        if found != str(code):
            raise SystemExit("Task %s action %d has code %s, expected %s" % (task_id, index, found, code))
        for old, new in replace.get("sub", {}).items():
            hits = 0
            for e in a.iter():
                if e.text and old in e.text:
                    e.text = e.text.replace(old, new)
                    hits += 1
            if not hits:
                raise SystemExit("Task %s action %d does not hold %r" % (task_id, index, old))
        if replace.get("uncond"):
            for c in a.findall("ConditionList"):
                a.remove(c)
        if replace.get("go_on") and a.find("se") is None:
            se = ET.Element("se")
            se.text = "false"
            a.insert(1, se)
        return a

    def span(self, task_id, first, last):
        return [copy.deepcopy(a) for a in self.src[task_id][first:last + 1]]

    def write(self, task_id, actions):
        task = self.tasks[task_id]
        for a in task.findall("Action"):
            task.remove(a)
        for i, a in enumerate(actions):
            a = copy.deepcopy(a)
            a.set("sr", "act%d" % i)
            task.append(a)

    def add_task(self, task_id, name, like):
        if task_id in self.tasks:
            raise SystemExit("Task id %s is already in the export" % task_id)
        t = ET.Element("Task", {"sr": "task" + task_id})
        for tag, text in (("cdate", self.tasks[like].findtext("cdate")), ("edate", self.tasks[like].findtext("edate")),
                          ("id", task_id), ("nme", name), ("pri", "100")):
            ET.SubElement(t, tag).text = text
        self.root.append(t)
        self.tasks[task_id] = t


# --- inline code ------------------------------------------------------------

CLASSIFY = r"""
// Owner of the staged command: the cache manager, the state router, or nobody.
var c = local('par1') || '';
var hop = (parseInt(local('hop'), 10) || 0) + 1;
var cache = /^(SESSION_CACHE_UPSERT|ORDER_CACHE_UPSERT|ROLLUP_DUE_TEMP|REQUEST_STATE_REGISTER|REQUEST_STATE_CONSUME)$/;
var route = cache.test(c) ? 'cache' : (/^[A-Z][A-Z_]+$/.test(c) ? 'state' : 'none');
if (hop > 5) { route = 'none'; flash('TDS_Apply_Command: too many staged commands'); }
setLocal('hop', String(hop));
setLocal('cmd_route', route);
setLocal('cmd_applied', c);
setLocal('tds_state_owner', '');
"""

NEXT_COMMAND = r"""
// An owner can stage a follow-up command (SESSION_OPEN, PRUNE, ENQUEUE_REORDER).
var c = local('par1') || '';
setLocal('cmd_more', (c !== '' && c !== local('cmd_applied')) ? 'true' : 'false');
"""

ROUTE_INPUT = r"""
// par1 is a cluster (JSON) or origin|destination|mode|time|type. par2 is the API
// key: keep it, because the request builder overwrites par2.
var p = local('par1') || '';
setLocal('api_key', local('par2') || '');
if (p.indexOf('{') !== 0) {
    var f = p.split('|');
    for (var i = 0; i < 5; i++) setLocal('par1' + (i + 1), f[i] || '');
}
"""

SIM_START = r"""
var now = String(Math.floor(Date.now() / 1000));
var here = global('User_Loc') || '';
setLocal('api_key', local('par1') || '');
setLocal('idx', '1');
setLocal('virtual_loc', here);
setLocal('vcar_loc', global('Car_Loc') || here);
setLocal('virtual_time', now);
setLocal('tds_pass_id', now);
// Until the pass ends, the itinerary holds only a part of the plan.
setGlobal('TDS_Open_Pass', now);
MARK('SYNC_PLAN_START');
setLocal('block_runs', '0');
setLocal('rows_done', '|');
setLocal('bounty_idx', '');
// The publish step projects the last status. Tell the planner to read the live location.
setGlobal('Current_Status', 'Updating');
// The planner counts this pass's walks from zero; every pass plans the day again.
setGlobal('Daily_Walk_Meters', '0');
"""

READ_BLOCK = r"""
var STATE = ['tds_sim_next_idx', 'tds_sim_time', 'tds_sim_loc', 'tds_sim_car', 'tds_sim_at_base'];
var MAX_BLOCK_RUNS = 80;
var idx = parseInt(local('idx'), 10);
var runs = (parseInt(local('block_runs'), 10) || 0) + 1;
var env = null;
try { env = JSON.parse(local('block_queue')); } catch (e) { env = null; }
var state = 'ROWS', fail = '';
setLocal('block_runs', String(runs));
setLocal('step_conflict', '');
setLocal('bounty_count', '0');
setLocal('tds_row_count', '0');
setLocal('row_idx', '0');
setLocal('notif_count', '0');
if (!env || !env.rows) {
    state = 'FAIL'; fail = 'the planner returned no block';
} else if (runs > MAX_BLOCK_RUNS) {
    state = 'FAIL'; fail = 'too many planning blocks';
} else if (env.stepConflict) {
    state = 'CONFLICT';
    // Plan this block again from its own start state.
    STATE.forEach(function (k) { setLocal(k, local('bk_' + k) || ''); });
    setLocal('step_conflict', env.stepConflict);
    var wanted = (local('api_bounty_queue') || '').split('|').filter(function (x) { return x; });
    if (wanted.length > 0 && local('bounty_idx') !== String(idx)) {
        state = 'BOUNTY';
        setLocal('bounty_idx', String(idx));
        setLocal('bounty_json', JSON.stringify(wanted));
        setLocal('bounty_count', String(wanted.length));
    }
} else {
    if (env.eof) state = 'EOF';
    // A return or pitstop before the event keeps the index: the next run starts from the base.
    else if (!(env.skipIdxUntil > idx || (env.skipIdxUntil === idx && env.rows.length > 0))) { state = 'FAIL'; fail = 'the planner did not advance'; }
    if (state !== 'EOF') STATE.forEach(function (k) { setLocal('bk_' + k, local(k) || ''); });
    setLocal('block_env', local('block_queue'));
    setLocal('tds_skip', String(env.skipIdxUntil));
    setLocal('tds_row_count', String(env.rows.length));
    setLocal('notif_count', String(env.notifications.length));
}
setLocal('block_state', state);
setLocal('block_fail', fail);
"""

PICK_BOUNTY = r"""
// A stored option is origin~destination~mode.
var f = JSON.parse(local('bounty_json'))[parseInt(local('n'), 10) - 1].split('~');
setLocal('route_req', [f[0], f[1], f[2], Math.floor(Date.now() / 1000), 'DEPART'].join('|'));
"""

PICK_NOTIFICATION = r"""
// title|text|TDS_CLEAR_DEFAULT|route key|series id. A title can hold the separator.
var f = JSON.parse(local('block_env')).notifications[parseInt(local('n'), 10) - 1].split('|');
var id = f.pop(), key = f.pop(), cmd = f.pop(), text = f.pop();
setLocal('notif_title', f.join('|'));
setLocal('notif_text', text);
setLocal('notif_action', cmd + '|' + key);
setLocal('notif_id', id);
"""

NEXT_ROW = r"""
// One pass plans each leg once. A repeated leg means that the pass is in a loop.
var pos = (parseInt(local('row_idx'), 10) || 0) + 1;
var row = JSON.parse(local('block_env')).rows[pos - 1];
var done = local('rows_done') || '|';
var state = 'DONE';
if (row) {
    var key = row.rowType + '~' + row.evId + '|';
    state = done.indexOf('|' + key) === -1 ? 'ROW' : 'REPEAT';
    setLocal('rows_done', done + key);
    setLocal('row_idx', String(pos));
}
setLocal('row_state', state);
"""

PICK_ROW = r"""
var row = JSON.parse(local('block_env')).rows[parseInt(local('row_idx'), 10) - 1];
var from = local('virtual_loc') || '';
// A settled leg, and a leg without an estimate, need a real route.
var needed = row.coords !== from && (row.currentLegStable || row.routeDurationSecs === null || row.routeDistanceMiles === null);
setLocal('row_title', row.title);
setLocal('row_coords', row.coords);
setLocal('row_mode', row.mode);
setLocal('row_depart', String(row.departTime));
setLocal('route_req', [from, row.coords, row.mode, row.apiTimeUnix, row.apiTimeType].join('|'));
setLocal('route_needed', needed ? 'true' : 'false');
setLocal('api_result_json', '');
setLocal('block_queue', JSON.stringify({ schemaVersion: 1, rows: [row], eof: false, skipIdxUntil: 0, stepConflict: null, notifications: [] }));
"""

UNPACK_ROUTE = r"""
var r = null;
try { r = JSON.parse(local('api_result_json')); } catch (e) { r = null; }
var ok = !!r && r.durationSecs > 0;
setLocal('api_duration_secs', ok ? String(r.durationSecs) : '');
setLocal('api_distance_miles', ok ? String(r.distanceMiles) : '');
setLocal('api_transit_steps', ok ? String(r.transitSteps || '') : '');
if (ok && local('row_mode') === 'WALK') {
    setGlobal('Daily_Walk_Meters', String((parseInt(global('Daily_Walk_Meters'), 10) || 0) + Math.round(r.distanceMeters || 0)));
}
"""

AFTER_ROW = r"""
setLocal('virtual_loc', local('row_coords'));
setLocal('virtual_time', local('row_depart'));
if (local('row_mode') === 'DRIVE') setLocal('vcar_loc', local('row_coords'));
"""

NEXT_BLOCK = r"""
setLocal('idx', local('tds_skip'));
setLocal('virtual_loc', local('tds_sim_loc'));
setLocal('vcar_loc', local('tds_sim_car'));
setLocal('virtual_time', local('tds_sim_time'));
"""

PROMPT_CHOICE = r"""
// A choice is a planner command or a submenu (JSON). No choice stops the pass.
var sub = 'false', choice = 'HALTED';
try {
    var menu = JSON.parse(local('current_menu'));
    var pos = parseInt(local('atposition'), 10) - 1;
    var picked = (menu.payloads || menu.s || [])[pos];
    if (picked !== undefined && picked !== null) {
        choice = String(picked).trim();
        if (choice.indexOf('{') === 0) { sub = 'true'; setLocal('next_payload', choice); }
    }
} catch (e) { flash('Selection Error: ' + e.message); }
setLocal('is_sub', sub);
setLocal('final_return', choice);
"""

DEFAULT_KEYS = r"""
// The proposal is shown under the route key, and the applied note under the series id.
var key = (local('par1') || '').replace(/^TDS_(SET|CLEAR)_DEFAULT\|/, '').trim();
setLocal('cancel_key', key);
setLocal('cancel_series', key.split('^')[0]);
"""

STOP_BASE = r"""
// Log a stop makes the current place a temporary base. It ends after STOP_SECS,
// or when the phone leaves, so that later trips return to the real base again.
var STOP_SECS = 14400, LEAVE_METRES = 300, METRES_PER_DEGREE = 111320;
var here = (local('gl_coordinates') || '').split(',').map(Number);
var fixed = here.length === 2 && isFinite(here[0]) && isFinite(here[1]) && !(here[0] === 0 && here[1] === 0);
var now = Math.floor(Date.now() / 1000);
var base = global('AdHoc_Base') || '';
if (global('Ad_Hoc') === 'true') {
    if (fixed) setGlobal('AdHoc_Base', [now, now + STOP_SECS, here.join(','), 'false', 'Stop', 'Temp'].join('~'));
    else flash('Log a stop: there is no location fix');
    setGlobal('Ad_Hoc', 'false');
} else if (/~Stop~Temp$/.test(base)) {
    var f = base.split('~'), at = f[2].split(',').map(Number);
    var dy = here[0] - at[0], dx = (here[1] - at[1]) * Math.cos(at[0] * Math.PI / 180);
    var left = fixed && Math.sqrt(dx * dx + dy * dy) * METRES_PER_DEGREE > LEAVE_METRES;
    // Exports before this change stored the end as 5000000000: remove those too.
    if (left || now > parseInt(f[1], 10) || f[0] === '0') setGlobal('AdHoc_Base', '');
}
"""

SYNC_DATA = r"""
MARK('SYNC_CAR_AND_LOCATION_READ');
// Tasker leaves a variable name in place of a missing value. When the car does not
// answer (for example in an underground car park), keep the last known values.
var LATLON = /^-?[0-9.]+,-?[0-9.]+$/;
var known = function (name) { var v = String(local(name) || ''); return /^[a-zA-Z0-9.-]+$/.test(v) ? v : ''; };
var car = known('latitude') + ',' + known('longitude');
var phone = String(local('gl_coordinates') || '').replace(/ /g, '');
setGlobal('Batt_Warned', 'false');
if (LATLON.test(phone)) setGlobal('User_Loc', phone);
else if (!LATLON.test(global('User_Loc') || '')) setGlobal('User_Loc', '');
if (LATLON.test(car)) setGlobal('Car_Loc', car);
// The phone is in the car while Bluetooth is connected.
else if (global('Car_Connected') === 'true') setGlobal('Car_Loc', LATLON.test(phone) ? phone : '');
else if (!LATLON.test(global('Car_Loc') || '')) setGlobal('Car_Loc', '');
[['usable_battery_level', 'Car_Battery'], ['charge_limit', 'Car_Charge_Limit']].forEach(function (f) {
    if (known(f[0])) setGlobal(f[1], known(f[0]));
});
// These change quickly, so an old value is not useful.
setGlobal('Charging', known('charging_state'));
setGlobal('Car_Speed', known('speed') || '0');
setGlobal('Car_Climate', known('climate_on') || 'false');
"""

CAR_PARKED = r"""
// Bluetooth disconnects where the car is parked. An unknown position is better
// than the position before this drive: the planner then uses the phone location.
var phone = String(local('gl_coordinates') || '').replace(/ /g, '');
setGlobal('Car_Loc', /^-?[0-9.]+,-?[0-9.]+$/.test(phone) ? phone : '');
"""

STOP_OPTIONS = r"""
var itin = [];
try { itin = JSON.parse(local('return_value')) || []; } catch (e) { itin = []; }
var leg = itin[0] || {};
var stops = String(leg.pendingStopsRaw || '').split(',').filter(function (s) { return s; });
setLocal('menu_options', stops.map(function (s) { return s + 'm'; }).concat(['Extra Stop']).join(','));
setLocal('active_target_id', stops.length > 0 ? leg.targetEventId : '');
setLocal('has_target', stops.length > 0 ? 'true' : 'false');
"""

PICK_CHANGE = """
var part = (local('command_text') || '').split('|');
setLocal('change_key', part[1] || '');
setLocal('change_id', part[2] || '');
"""

MENU_CHOICE = "var ACTIONS = {\n%s\n};\nsetLocal('command_text', ACTIONS[(local('ld_selected') || '').trim()] || '');"


# Android takes the sound from the notification category, and AutoNotification gives a new category the
# importance that matches the priority. PRIORITY_LOW gives a category without sound, vibration or pop-up.
PRIORITY_LOW = "-1"
DASHBOARD_CHANNEL = ("tesla_dashboard", "Tesla dashboard")
NOTICE_CHANNEL = ("tesla_notices", "Tesla notices")


def quiet(action, channel):
    """Show an AutoNotification without sound, in its own category."""
    values = next(action.iter("Vals"))
    values.find("NotificationChannelId").text, values.find("NotificationChannelName").text = channel
    priority = values.find("config_notification_priority")
    blurb = values.find("com.twofortyfouram.locale.intent.extra.BLURB")
    blurb.text = blurb.text.replace("Priority: " + priority.text, "Priority: " + PRIORITY_LOW)
    priority.text = PRIORITY_LOW
    return action


# --- wiring -----------------------------------------------------------------

def build(p):
    p.add_task(APPLY_ID, APPLY, like="12")
    proposal = quiet(p.take("17", 2, 166160670), NOTICE_CHANNEL)  # keeps its "%propose_default is set" condition
    p.write(APPLY_ID, [
        jslet(CLASSIFY, label="CLASSIFY"),
        ret("NONE", cond=("%cmd_route", MATCH, "none")),
        if_(("%cmd_route", MATCH, "cache")),
        script("Route_Cache_Manager.js"),
        elif_(("%cmd_route", MATCH, "state")),
        script("TDS_State_Command.js"),
        script("Trip_State_Reducer.js", cond=("%tds_state_owner", MATCH, "Trip_State_Reducer")),
        script("Override_Handler.js", cond=("%tds_state_owner", MATCH, "Override_Handler")),
        endif(),
        jslet(NEXT_COMMAND),
        goto("CLASSIFY", cond=("%cmd_more", MATCH, "true")),
        proposal,
        ret("%return_value"),
    ])

    p.write("18", [*p.span("18", 0, 0), p.take("51", 3, 366, go_on=True), jslet(CAR_PARKED),
        # The car forgets a route after it is parked, so the next drive can need the same route again.
        # A short Bluetooth interruption during a drive must not send it again.
        p.take("47", 0, 30),
        clear("%Tesla_Last_Nav", cond=("%PACTIVE", NOT_MATCH, "*,TDS_BT_Connect,*")),
        setv("%Car_Parked_At", "%TIMES", cond=("%PACTIVE", NOT_MATCH, "*,TDS_BT_Connect,*"))])

    # Planning -----------------------------------------------------------
    p.write("56", [
        p.take("56", 0, 129),
        script("Log_Export.js"),  # the complete last sync, also when it stopped early
        jslet("writeFile('%s', '', false);\nMARK('SYNC_START');".replace("%s", LOG_FILE)),  # one log for each sync
        run("Proc_Init_Engine", "%clean_api_key", result="%init_outcome"),
        run("Proc_Run_Simulation", "%clean_api_key", result="%sim_outcome"),
        clear("%clean_api_key"),
        clear("%TDS_Open_Pass"),  # also after a failure: the last action must do all its work
        jslet("MARK('SYNC_PLAN_END');"),
        *p.span("56", 4, 5),
        p.take("56", 6, 547, sub={"%User_loc": "%User_Loc"}),
        # A normal sync shows no message; a failure does.
        if_(("%sim_outcome", NOT_MATCH, "Simulation Completed*")),
        p.take("56", 7, 548),
        endif(),
        script("Log_Export.js"),
    ])

    p.write("3", p.span("3", 1, len(p.src["3"]) - 1))  # without the "Dispatcher Running" message

    p.write("51", [
        setv("%api_key", "%par1"),
        *p.span("51", 1, 2),
        p.take("51", 3, 366, go_on=True),  # there can be no location fix underground
        jslet(STOP_BASE),  # replaces actions 4 to 7, which never removed the temporary base
        jslet(SYNC_DATA),  # replaces actions 8, 10 and 11, which stored a missing value as its variable name
        script("Battery_Logger.js"),  # needs the car values that this task just read
        *p.span("51", 9, 9),
        *p.span("51", 12, 14),
        clear("%par1"), clear("%par2"),
        p.take("51", 16, 131),
        apply_staged(),  # cache rollup, then the override prune that it stages
        *p.span("51", 17, 25),
        clear("%http_data"),
        p.take("51", 26, 339, sub={"key:%par1": "key:%api_key"}, go_on=True),
        script("Geocode_Updater.js"),
        p.take("51", 28, 40),
        p.take("51", 16, 131),  # read the events again with the new coordinates
        clear("%par1"), clear("%par2"),
        p.take("51", 29, 38),
        setv("%cluster_idx", "1"),
        clear("%par1", label="NEXT_CLUSTER"), clear("%cluster_eof"),
        script("Cluster_Builder.js"),
        if_(("%cluster_eof", MATCH, "false")),
        run("Proc_Get_Route", "%par1", "%api_key", "%cluster_result", cond=("%par1", MATCH, "{*")),
        setv("%cluster_idx", "%cluster_idx + 1", maths=1),
        goto("NEXT_CLUSTER"),
        endif(),
        clear("%par1"), clear("%par2"),
        p.take("51", 30, 131),
        *publish_staged(),
        apply_staged("%tds_release_par1", "%tds_release_par2", cond=("%tds_release_par1", IS_SET, "")),
        p.take("51", 32, 130),
        ret("OK"),
    ])

    p.write("53", [
        jslet(ROUTE_INPUT),
        script("Gatekeeper.js"),
        if_(("%cluster_bypass", MATCH, "true")),
        apply_staged(),
        elif_(("%cache_hit", NOT_MATCH, "true")),
        script("API_JSON_Build.js"),
        if_(("%api_request_body", IS_SET, "")),
        apply_staged(),
        p.take("53", 5, 339, sub={"X-Goog-Api-Key: %par2": "X-Goog-Api-Key: %api_key",
                                  "routes.duration,": "routes.duration,routes.distanceMeters,routes.optimizedIntermediateWaypointIndex,"}),
        p.take("53", 6, 410, sub={"%http_data": '{"correlation":%api_correlation,"response":%http_data}'}),
        clear("%par1"), clear("%par2"),
        script("API_Parser.js"),
        apply_staged(),
        apply_staged("%tds_consume_par1", "%tds_consume_par2"),
        endif(),
        endif(),
        ret("%api_return_json"),
    ])

    # A day without places has no geofence list: stop after the old geofences are removed.
    p.write("48", [*p.span("48", 0, 0), *p.span("48", 2, 7), stop(cond=("%par1", NOT_MATCH, "*,*")), *p.span("48", 8, 16)])

    route = lambda **kw: run("Proc_Get_Route", "%route_req", "%api_key", "%api_result_json", **kw)
    p.write("19", [
        jslet(SIM_START),
        clear("%par1", label="RUN_BLOCK"), clear("%par2"), clear("%block_queue"), clear("%api_bounty_queue"),
        script("Sandbox_Engine.js"),
        apply_staged(),
        jslet(READ_BLOCK),
        ret("Simulation Failed: %block_fail", cond=("%block_state", MATCH, "FAIL")),
        if_(("%block_state", MATCH, "BOUNTY")),
        for_("%n", "1:%bounty_count"),
        jslet(PICK_BOUNTY),
        route(),
        endfor(),
        goto("RUN_BLOCK"),
        endif(),
        if_(("%block_state", MATCH, "CONFLICT")),
        run("Proc_UI_Prompt", "%step_conflict", result="%conflict_status"),
        ret("Simulation Stopped: no choice was made", cond=("%conflict_status", MATCH, "HALTED")),
        ret("Simulation Stopped: change the calendar", cond=("%conflict_status", MATCH, "HALT_ENGINE")),
        goto("RUN_BLOCK"),
        endif(),
        if_(("%notif_count", "7", "0")),
        for_("%n", "1:%notif_count"),
        jslet(PICK_NOTIFICATION),
        quiet(p.take("54", 7, 166160670, sub={"%notif_item1": "%notif_title", "%notif_item2": "%notif_text",
                                              "%notif_item3": "%notif_action", "%notif_item4": "%notif_id"}), NOTICE_CHANNEL),
        endfor(),
        endif(),
        jslet(NEXT_ROW, label="NEXT_ROW"),
        ret("Simulation Failed: the planner repeated a leg", cond=("%row_state", MATCH, "REPEAT")),
        if_(("%row_state", MATCH, "ROW")),
        jslet(PICK_ROW),
        route(cond=("%route_needed", MATCH, "true")),
        jslet(UNPACK_ROUTE),
        clear("%par1"), clear("%par2"), clear("%cal_*", 1), clear("%depart_*", 1),
        script("Compiler.js"),
        *publish_staged(),
        *p.span("54", 37, 39),
        p.take("54", 40, 523, sub={"%block_step2": "%row_title"}),
        p.take("54", 41, 43),
        p.take("54", 42, 523, sub={"%block_step2": "%row_title"}),
        *p.span("54", 43, 44),
        jslet(AFTER_ROW),
        # In the car: send the first route now, not after all the days are planned.
        run("Tesla_Schedule_Next", "during_pass", cond=[("%Car_Connected", MATCH, "true"), ("%TDS_Nav_Pass", NOT_MATCH, "%TDS_Open_Pass")]),
        if_(("%cal_title_out", IS_SET, ""), ("%cal_title_out", NOT_MATCH, "HOLD")),
        # Show the next trip now. The end of the sync shows the full plan.
        run("Proc_Render_Dashboard", cond=("%TDS_Dash_Pass", NOT_MATCH, "%TDS_Open_Pass")),
        *p.span("54", 55, 57),
        for_("%cal_i", "1:%cal_title_out(#)"),
        p.take("54", 59, 547, sub={"(%idx)": "(%cal_i)"}),
        p.take("54", 60, 547, sub={"(%idx)": "(%cal_i)"}),
        p.take("54", 61, 547, sub={"(%idx)": "(%cal_i)"}),
        p.take("54", 62, 464, sub={"%block_step3": "%row_coords"}),
        endfor(),
        endif(),
        goto("NEXT_ROW"),
        endif(),
        if_(("%block_state", MATCH, "EOF")),
        clear("%par1"), clear("%par2"),
        script("Compiler.js"),  # retires the legs of the previous pass
        *publish_staged(),
        ret("Simulation Completed Successfully"),
        endif(),
        jslet(NEXT_BLOCK),
        goto("RUN_BLOCK"),
    ])

    # Dashboard ----------------------------------------------------------
    p.write("60", [
        *p.span("60", 0, 1),
        p.take("60", 2, 166160670, sub={
            "You have %ui_batt_current%, but need %ui_batt_needed% for today's trips.": "%ui_batt_alert"}),
        *p.span("60", 3, 4),
        # Each sync shows this again. Only the charge warning above and the questions of the planner make a sound.
        *[quiet(p.take("60", i, 166160670), DASHBOARD_CHANNEL) for i in range(5, len(p.src["60"]))],
    ])

    # Menus --------------------------------------------------------------
    p.write("59", [
        *p.span("59", 0, 5),
        jslet(PROMPT_CHOICE),
        if_(("%is_sub", MATCH, "true")),
        run("Proc_UI_Prompt", "%next_payload", result="%final_return"),
        elif_(("%final_return", NOT_MATCH, "HALT*")),
        p.take("59", 10, 131),
        apply_staged(),
        endif(),
        ret("%final_return"),
    ])

    mapping = ",\n".join("  '%s': '%s'" % pair for pair in MENU)
    dialog = p.take("38", 0, 378, sub={"Delay Departure": "Tesla"})
    dialog.find("Str[@sr='arg3']").text = "%menu_options"
    router = [p.take("39", i, code) for i, code in enumerate(
        [37, 130, 43, 130, 43, 130, 43, 130, 43, 130, 43, 130, 130, 43, 130, 130, 43, 389, 130, 43, 130, 43, 130, 38, 512])]
    for i in (11, 14):  # the caller needs the result
        router[i].find("Int[@sr='arg1']/var").text = "%priority+1"
    p.write("39", [
        # TDS_Trip|<event id>: a tap on a trip in the scene. TDS_Change|<override key>|<event id>: a change to it.
        if_(("%command_text", MATCH, "TDS_Change|*")),
        jslet(PICK_CHANGE),
        run("Proc_Override_Injector", "%change_id", "%change_key", result="%do_engine_rerun"),
        run("Tesla_Daily_Sync", wait=False, cond=("%do_engine_rerun", MATCH, "true")),
        stop(),
        endif(),
        if_(("%command_text", MATCH, "TDS_Menu/TDS_Trip|*")),
        setv("%dash_view", "scene"),
        script("Dashboard.js"),
        script("Menu_Options.js"),
        script("Dashboard_Scene.js"),
        if_(("%scene_json", MATCH, "{*")),
        show_scene("%scene_json"),
        stop(cond=("%err", NOT_SET, "")),
        jslet("MARK('SCENE_NOT_SHOWN');"),
        endif(),
        dialog,
        stop(cond=("%ld_selected", NOT_SET, "")),
        jslet(MENU_CHOICE % mapping),
        endif(),
        *router,
    ])

    # Run Both Together: a tap in a scene can come while the task that shows the scene still runs.
    if p.tasks["39"].find("rty") is None:
        ET.SubElement(p.tasks["39"], "rty")
    p.tasks["39"].find("rty").text = "2"

    cancel = lambda var: p.take("10", 1, 2046367074, sub={"%par1": var}, go_on=True)
    p.write("10", [
        jslet(DEFAULT_KEYS),
        p.take("10", 0, 131),
        apply_staged(),
        cancel("%cancel_key"),
        cancel("%cancel_series"),
        p.take("10", 2, 130),
    ])
    p.write("17", [p.take("17", 0, 131), apply_staged(), p.take("17", 1, 548), p.take("17", 3, 126)])
    # The user asked for the route, so send it even when it was the last one sent.
    resend = [clear("%Tesla_Last_Nav"), clear("%Google_Last_Nav")]
    p.write("41", [*resend, clear("%par1"), p.take("41", 0, 131), apply_staged(), *p.span("41", 1, 3)])
    p.write("8", [*resend, *p.span("8", 0, 1), clear("%par1"), p.take("8", 2, 131), apply_staged(), *p.span("8", 3, 4)])
    p.write("5", [clear("%par1"), p.take("5", 0, 131), apply_staged(), p.take("5", 1, 130)])
    p.write("57", [
        setv("%par1", "readActiveGeneration:itinerary"),
        script("TDS_Helper.js"),
        jslet(STOP_OPTIONS),
        p.take("57", 2, 378),
        stop(cond=("%ld_selected", NOT_SET, "")),
        p.take("57", 0, 547),  # the current place becomes a temporary base only after a choice
        clear("%par1"), clear("%par2"),
        if_(("%has_target", MATCH, "true")),
        p.take("57", 3, 131),
        apply_staged(),
        endif(),
        p.take("57", 4, 130),
    ])

    # The exported script actions need the same protection as the generated ones.
    for t in p.tasks.values():
        for a in t.findall("Action"):
            if a.findtext("code") == "131":
                new = script(a.find("Str[@sr='arg0']").text.split("/")[-1])
                a.find("code").text = "129"
                a.find("Str[@sr='arg0']").text = new.find("Str[@sr='arg0']").text

    for task_id, name in RETIRED.items():
        t = p.tasks.pop(task_id)
        if t.findtext("nme") != name:
            raise SystemExit("Task %s is %s, expected %s" % (task_id, t.findtext("nme"), name))
        p.root.remove(t)
    tids = p.root.find("Project/tids")
    tids.text = ",".join([i for i in tids.text.split(",") if i not in RETIRED] + [APPLY_ID])


def check(p):
    names = {t.findtext("nme") for t in p.tasks.values()}
    ids = set(p.tasks)
    assert set(p.root.find("Project/tids").text.split(",")) == ids, "the project task list is wrong"
    for prof in p.root.findall("Profile"):
        for tag in ("mid0", "mid1"):
            assert prof.findtext(tag) is None or prof.findtext(tag) in ids, prof.findtext("nme")
    for t in p.tasks.values():
        acts = Project._actions(t)
        labels = {a.findtext("label") for a in acts}
        depth = {"37": 0, "39": 0}
        for a in acts:
            code = a.findtext("code")
            if code == "130":
                target = a.find("Str[@sr='arg0']").text
                assert target in names, "%s calls missing task %s" % (t.findtext("nme"), target)
            if code == "135":
                assert a.find("Str[@sr='arg2']").text in labels, "missing label in " + t.findtext("nme")
            for opener, closer in (("37", "38"), ("39", "40")):
                depth[opener] += (code == opener) - (code == closer)
                assert depth[opener] >= 0, t.findtext("nme")
        assert not any(depth.values()), "unbalanced blocks in " + t.findtext("nme")


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    p = Project(sys.argv[1])
    build(p)
    check(p)
    ET.indent(p.root, "\t")
    text = ET.tostring(p.root, encoding="unicode") + "\n"
    if re.search(r"AIza[\w-]{20,}", text):
        raise SystemExit("The output holds a Google API key; remove it from the export first")
    with open(sys.argv[2], "w", encoding="utf-8") as f:
        f.write(text)
    print("Wrote %s: %d tasks, %d profiles" % (sys.argv[2], len(p.tasks), len(p.root.findall("Profile"))))


if __name__ == "__main__":
    main()
