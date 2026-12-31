// ==========================================
// TDS DASHBOARD SCENE (v1.0)
// Builds the full screen that a tap on the notification opens (Tasker Scenes V2).
// Reads the locals that Dashboard.js (%ui_*) and Menu_Options.js (%menu_actions)
// staged in the same task. Stages %scene_json, or an empty value when it cannot
// build the scene: the task then shows the list. No file or global writes.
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
function button(id, label, actions, main) {
    return { type: "Box", id: id, contentAlignment: "Center",
        modifiers: [{ type: "Weight", amount: "1" }, { type: "Clip", shape: "Rounded", radius: "24" },
            { type: "Background", color: main ? "primaryContainer" : "surfaceVariant" }, { type: "Padding", horizontal: "8", vertical: "14" }],
        children: [text(id + "_label", label, 15, main ? "onPrimaryContainer" : "onSurfaceVariant")],
        eventHandlers: { handlers: [{ events: [{ type: "click" }], actions: actions }] } };
}

try {
    var trips = JSON.parse(localText("ui_trips"));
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
        var color = trip.alert ? "onErrorContainer" : "onSurface";
        var details = [trip.arriveUnix > 0 ? "Arrives " + clock(trip.arriveUnix) : "", trip.notes].filter(Boolean).join("  ");
        var card = [text("trip_" + i + "_title", clock(trip.departUnix) + " " + trip.icon + " " + trip.title, 17, color, i === 0)];
        if (details) card.push(text("trip_" + i + "_details", details, 14, color));
        if (trip.alert) card.push(text("trip_" + i + "_alert", trip.alert, 14, color, true));
        body.push(panel("trip_" + i, trip.alert ? "errorContainer" : "surfaceContainer", card));
    });

    var CLOSE = { type: "DismissLayout" };
    var buttons = actions.map(function (a, n) { return button("action_" + n, a[0], [{ type: "TaskerCommand", command: a[1] }, CLOSE], true); });
    buttons.push(button("close", "Close", [CLOSE], false));
    var rows = [];
    for (var b = 0; b < buttons.length; b += SCENE_BUTTONS_IN_ROW) {
        rows.push({ type: "Row", id: "row_" + b, horizontalArrangement: "SpacedBy", spacing: "8", modifiers: [{ type: "FillWidth" }],
            children: buttons.slice(b, b + SCENE_BUTTONS_IN_ROW) });
    }

    setLocal("scene_json", JSON.stringify({
        name: "Tesla_Dashboard", defaultDisplayMode: "Fullscreen",
        root: { type: "Column", id: "root", verticalArrangement: "SpacedBy", spacing: "8",
            modifiers: [{ type: "FillSize" }, { type: "Background", color: "surface" }, { type: "Padding", start: "16", end: "16", top: "40", bottom: "32" }],
            children: [
                text("status", localText("ui_next_loc") || "Tesla", 20, "onSurface", true),
                { type: "Column", id: "plan", verticalArrangement: "SpacedBy", spacing: "8", children: body,
                    modifiers: [{ type: "FillWidth" }, { type: "Weight", amount: "1" }, { type: "VerticalScroll" }] }
            ].concat(rows) }
    }));
} catch (e) {
    setLocal("scene_json", "");
    flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global("TDS_Active_Generation") || null,
        component: "Dashboard_Scene", severity: "warn", code: "SCENE_BUILD_FAILED", tripId: null, details: { error: String(e && e.name || "Error") } /* a message can quote a title */ }));
}
})();
