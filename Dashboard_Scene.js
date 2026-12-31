// TESLA_CONFIG.json (gitignored) overrides device setup; see TESLA_CONFIG.example.json.
// The anchor path Tasker/Tesla/ is the Tasker install root.
var TESLA_CFG = {};
try { TESLA_CFG = JSON.parse(readFile("Tasker/Tesla/TESLA_CONFIG.json") || "{}"); } catch (e) { TESLA_CFG = {}; }
var DATA_ROOT = (TESLA_CFG && typeof TESLA_CFG.dataRoot === "string" && TESLA_CFG.dataRoot) || "Tasker/Tesla/Data/";
// Normalize: a dataRoot without a trailing slash would silently concatenate into
// invalid paths (R4-WARNING on the extraction refactor).
if (DATA_ROOT.charAt(DATA_ROOT.length - 1) !== "/") { DATA_ROOT += "/"; }

// ==========================================
// TDS DASHBOARD SCENE (v1.0)
// Builds the full screen that a tap on the notification opens (Tasker Scenes V2).
// Reads the locals that Dashboard.js (%ui_*) and Menu_Options.js (%menu_actions)
// staged in the same task. Stages %scene_json, or an empty value when it cannot
// build the scene: the task then shows the list. No file or global writes.
// With %command_text = "TDS_Trip|<event id>" it builds the screen of that trip and its changes.
// ==========================================

(function () {
var SCENE_BUTTONS_IN_ROW = 2;
var SCENE_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
var SCENE_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function localText(name) {
    var value = String(local(name) || "").trim();
    return value.indexOf("%" + name) === 0 ? "" : value; // Tasker gives the name of an unset variable
}
// Tasker replaces %name and @{key} in the layout. Text from the calendar must stay text.
function plain(value) {
    return String(value).replace(/%(?=[A-Za-z])/g, "％").replace(/@\{/g, "@ {");
}
var CLOSE = { type: "DismissLayout" };
function tap(command) { return { handlers: [{ events: [{ type: "click" }], actions: command ? [{ type: "TaskerCommand", command: command }, CLOSE] : [CLOSE] }] }; }
function readJson(path) {
    var raw = readFile(path) || "";
    if (!raw || raw.indexOf("%") === 0) return null;
    try { return JSON.parse(raw); } catch (e) { return null; }
}
// The event that a leg serves: a drive to a parking place, a walk to the car or a break comes before
// it. "" for a return or an end of the day, which has no event to change.
function eventOf(legId) {
    var id = String(legId || "").replace(/^PRK_/, "").replace(/^(REC_EV_|REC_PIT_|PIT_)/, "");
    return /^(EOD_|REC_|PIT_|MANUAL_RETURN)/.test(id) || !/^[0-9A-Za-z_]+$/.test(id) ? "" : id;
}
// The changes that the planner supports for one event: [label, override key of Override_Injector.js].
// The same key again removes the change.
var SCENE_MODES = [["walk", "🚶 Walk", "Forced_Walks"], ["transit", "🚆 Transit", "Forced_Transit"], ["lift", "🚕 Lift", "Forced_Lifts"], ["drive", "🚗 Drive", "Forced_Drives"]];
function changesFor(id, trips, override) {
    if (override.skip) return [["↩️ Restore Trip", "Skipped_Events"]];
    var legs = trips.filter(function (t) { return t.id === id; });
    if (legs.length === 0) return [];
    var hasLeg = function (prefix) { return trips.some(function (t) { return t.id === prefix + id; }); };
    var planned = hasLeg("PRK_") ? "drive" : String(legs[0].mode).toLowerCase();
    var chosen = String(override.mode || "");
    var changes = [];
    SCENE_MODES.forEach(function (m) {
        if (chosen.replace("_chain", "") === m[0]) changes.push(["↩️ Undo " + m[1].split(" ")[1], chosen === m[0] ? m[2] : (m[0] === "drive" ? "Forced_Drive_Chains" : "Forced_Lift_Chains")]);
        else if (planned !== m[0] && !(m[0] === "drive" && legs[0].carParked)) changes.push([m[1], m[2]]);
    });
    if (override.pitstop === "forced") changes.push(["↩️ Undo Pitstop", "Forced_Pitstops"]);
    else if (override.pitstop === "skipped") changes.push(["↩️ Undo No Pitstop", "Skipped_Pitstops"]);
    else changes.push(hasLeg("PIT_") ? ["🏠 No Pitstop", "Skipped_Pitstops"] : ["🏠 Add Pitstop", "Forced_Pitstops"]);
    if (!/_(IN|OUT)$/.test(id)) changes.push(["⏭️ Skip Trip", "Skipped_Events"]); // a stay is not a trip to skip
    return changes;
}
function clock(unix) {
    var d = new Date(unix * 1000);
    return d.getHours() + ":" + ("0" + d.getMinutes()).slice(-2);
}
function dayName(unix) {
    var d = new Date(unix * 1000);
    if (d.toDateString() === new Date().toDateString()) return "Today";
    return SCENE_DAYS[d.getDay()] + " " + d.getDate() + " " + SCENE_MONTHS[d.getMonth()];
}
function text(id, value, size, color, bold) {
    var t = { type: "Text", id: id, text: plain(value), textSize: String(size), color: color };
    if (bold) t.textStyle = { fontWeight: "Bold" };
    return t;
}
function panel(id, color, children) {
    return { type: "Column", id: id, verticalArrangement: "SpacedBy", spacing: "4", children: children,
        modifiers: [{ type: "FillWidth" }, { type: "Clip", shape: "Rounded", radius: "16" }, { type: "Background", color: color }, { type: "Padding", all: "14" }] };
}
// The Button component showed no text on the phone (Tasker 6.8.2-beta), so a button is a Box with a Text.
function button(id, label, command, main) {
    return { type: "Box", id: id, contentAlignment: "Center",
        modifiers: [{ type: "Weight", amount: "1" }, { type: "Clip", shape: "Rounded", radius: "24" },
            { type: "Background", color: main ? "primaryContainer" : "surfaceVariant" }, { type: "Padding", horizontal: "8", vertical: "14" }],
        children: [text(id + "_label", label, 15, main ? "onPrimaryContainer" : "onSurfaceVariant")],
        eventHandlers: tap(command) };
}
function buttonRows(buttons) {
    var rows = [];
    for (var b = 0; b < buttons.length; b += SCENE_BUTTONS_IN_ROW) {
        rows.push({ type: "Row", id: "row_" + b, horizontalArrangement: "SpacedBy", spacing: "8", modifiers: [{ type: "FillWidth" }],
            children: buttons.slice(b, b + SCENE_BUTTONS_IN_ROW) });
    }
    return rows;
}
function tripCard(id, trip, isMain, full) {
    var color = trip.alert ? "onErrorContainer" : "onSurface";
    var card = [text(id + "_title", clock(trip.departUnix) + " " + trip.icon + " " + trip.title, 17, color, isMain)];
    var details = [trip.details, trip.notes].filter(Boolean).join("  ");
    if (details) card.push(text(id + "_details", details, 14, color));
    if (full && trip.place) card.push(text(id + "_place", "📍 " + trip.place, 14, color));
    if (full) trip.steps.forEach(function (step, n) { card.push(text(id + "_step_" + n, step, 14, color)); });
    if (trip.alert) card.push(text(id + "_alert", trip.alert, 14, color, true));
    return panel(id, trip.alert ? "errorContainer" : "surfaceContainer", card);
}
function screen(name, title, body, buttons) {
    setLocal("scene_json", JSON.stringify({
        name: name, defaultDisplayMode: "Fullscreen",
        root: { type: "Column", id: "root", verticalArrangement: "SpacedBy", spacing: "8",
            modifiers: [{ type: "FillSize" }, { type: "Background", color: "surface" }, { type: "Padding", start: "16", end: "16", top: "40", bottom: "32" }],
            children: [
                text("status", title, 20, "onSurface", true),
                { type: "Column", id: "plan", verticalArrangement: "SpacedBy", spacing: "8", children: body,
                    modifiers: [{ type: "FillWidth" }, { type: "Weight", amount: "1" }, { type: "VerticalScroll" }] }
            ].concat(buttonRows(buttons)) }
    }));
}

try {
    var trips = JSON.parse(localText("ui_trips"));
    var manifest = readJson(DATA_ROOT + "TDS_Run_Manifest.json") || {};
    var events = (manifest.state === "committed" && manifest.eventsPath && readJson(manifest.eventsPath)) || [];
    var overrides = (readJson(DATA_ROOT + "TDS_Overrides.json") || {}).eventOverrides || {};
    var overrideOf = function (id) { return (overrides.hasOwnProperty(id) && overrides[id]) || {}; };

    var opened = localText("command_text").split("|");
    if (opened[0] === "TDS_Trip") {
        var openId = opened[1] || "";
        var parts = trips.filter(function (t) { return eventOf(t.id) === openId; });
        var openEvent = events.filter(function (e) { return e.id === openId; })[0];
        var changes = changesFor(openId, trips, overrideOf(openId));
        var tripBody = parts.map(function (t, n) { return tripCard("trip_" + n, t, t.id === openId, true); });
        if (parts.length === 0) {
            tripBody.push(text("note", changes.length > 0 ? "This trip is skipped." : "This trip is not in the plan now.", 16, "onSurface"));
        }
        if (changes.length > 0) tripBody.push(text("help", "A change starts a sync. The new plan comes after some minutes.", 14, "onSurfaceVariant"));
        screen("Tesla_Trip", openEvent && openEvent.title || "Trip", tripBody, changes.map(function (c, n) {
            return button("change_" + n, c[0], "TDS_Change|" + c[1] + "|" + openId, true);
        }).concat([button("back", "Back", "TDS_Menu", false), button("close", "Close", "", false)]));
        return;
    }

    var actions = JSON.parse(localText("menu_actions"));
    var body = [];

    var notice = localText("ui_notice");
    if (notice) body.push(panel("notice", "tertiaryContainer", [text("notice_text", notice, 15, "onTertiaryContainer")]));

    var isShort = localText("batt_alert") === "true";
    var battColor = isShort ? "onErrorContainer" : "onSurface";
    var needed = localText("ui_batt_needed");
    var battery = [text("battery_now", localText("ui_batt_emoji") + " " + localText("ui_batt_current") + "% now" + (needed ? ", " + needed + "% needed" : ""), 18, battColor, true)];
    var battNote = localText("ui_batt_alert");
    if (battNote && needed) battery.push(text("battery_note", battNote, 14, battColor));
    body.push(panel("battery", isShort ? "errorContainer" : "surfaceContainer", battery));

    if (trips.length === 0) body.push(text("empty", "No upcoming trips", 16, "onSurface"));
    var day = "";
    trips.forEach(function (trip, i) {
        var name = dayName(trip.departUnix);
        if (name !== day) body.push(text("day_" + i, name, 16, "primary", true));
        day = name;
        var card = tripCard("trip_" + i, trip, i === 0, false);
        if (eventOf(trip.id)) card.eventHandlers = tap("TDS_Trip|" + eventOf(trip.id));
        body.push(card);
    });

    var nowSec = Math.floor(Date.now() / 1000);
    var skipped = events.filter(function (e) { return e && overrideOf(e.id).skip && eventOf(e.id) && parseInt(e.end, 10) > nowSec; });
    if (skipped.length > 0) body.push(text("skipped", "Skipped", 16, "primary", true));
    skipped.forEach(function (e, n) {
        var start = parseInt(e.start, 10);
        var label = (dayName(start) === "Today" ? "" : dayName(start) + " ") + clock(start) + " " + e.title;
        var card = panel("skipped_" + n, "surfaceVariant", [text("skipped_" + n + "_title", label, 15, "onSurfaceVariant")]);
        card.eventHandlers = tap("TDS_Trip|" + e.id);
        body.push(card);
    });

    screen("Tesla_Dashboard", localText("ui_next_loc") || "Tesla", body, actions.map(function (a, n) { return button("action_" + n, a[0], a[1], true); })
        .concat([button("close", "Close", "", false)]));
} catch (e) {
    setLocal("scene_json", "");
    flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global("TDS_Active_Generation") || null,
        component: "Dashboard_Scene", severity: "warn", code: "SCENE_BUILD_FAILED", tripId: null, details: { error: String(e && e.name || "Error") } /* a message can quote a title */ }));
}
})();
