// TESLA_CONFIG.json (gitignored) overrides device setup; see TESLA_CONFIG.example.json.
// The anchor path Tasker/Tesla/ is the Tasker install root.
var TESLA_CFG = {};
try { TESLA_CFG = JSON.parse(readFile("Tasker/Tesla/TESLA_CONFIG.json") || "{}"); } catch (e) { TESLA_CFG = {}; }
var DATA_ROOT = (TESLA_CFG && typeof TESLA_CFG.dataRoot === "string" && TESLA_CFG.dataRoot) || "Tasker/Tesla/Data/";
// Normalize: a dataRoot without a trailing slash would silently concatenate into
// invalid paths (R4-WARNING on the extraction refactor).
if (DATA_ROOT.charAt(DATA_ROOT.length - 1) !== "/") { DATA_ROOT += "/"; }

// ==========================================
// TDS MENU OPTIONS (v1.0)
// Stages %menu_actions for the scene (Dashboard_Scene.js): each option that is useful now.
// Stages %menu_options for the list that opens when the scene cannot. Hides each
// option that the dashboard already shows as a button, and each option that can
// do nothing now. Read-only: no file or global writes. The labels must match
// MENU in tasker/build_project.py, which holds the action of each label.
// ==========================================

(function () {
var MENU_AT_PLACE_M = 200;            // same limit as the return buttons in Dashboard.js
var MENU_WITH_CAR_M = 150;            // same limit as withCar in Dashboard.js
var MENU_TRIP_HORIZON_SECS = 86400;   // same horizon as Depart_Now.js
var SYNC_LABEL = "🔄 Sync";

function readJson(path) {
    var raw = readFile(path) || "";
    if (!raw || raw.indexOf("%") === 0) return null;
    try { return JSON.parse(raw); } catch (e) { return null; }
}
function globalText(name) {
    var value = String(global(name) || "").trim();
    return value.indexOf("%") === 0 ? "" : value; // Tasker gives the name of an unset variable
}
// Distance in metres, or null when a place is unknown.
function distance(a, b) {
    var p = a.split(",").map(parseFloat), q = b.split(",").map(parseFloat);
    if (p.length !== 2 || q.length !== 2 || p.concat(q).some(isNaN)) return null;
    var rad = Math.PI / 180;
    var h = Math.pow(Math.sin((q[0] - p[0]) * rad / 2), 2) +
        Math.cos(p[0] * rad) * Math.cos(q[0] * rad) * Math.pow(Math.sin((q[1] - p[1]) * rad / 2), 2);
    return 6371e3 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
function near(a, b, limit) {
    var d = distance(a, b);
    return d !== null && d < limit;
}

try {
    var nowSec = Math.floor(Date.now() / 1000);
    var manifest = readJson(DATA_ROOT + "TDS_Run_Manifest.json");
    var legs = (manifest && manifest.state === "committed" && manifest.itineraryPath && readJson(manifest.itineraryPath)) || [];
    var state = readJson(DATA_ROOT + "TDS_Trip_State.json") || {};
    var overrides = (readJson(DATA_ROOT + "TDS_Overrides.json") || {}).eventOverrides || {};

    var user = globalText("User_Loc"), car = globalText("Car_Loc");
    var home = globalText("Home_Coords"), base = globalText("TDS_Return_Coords");
    var atHome = near(user, home, MENU_AT_PLACE_M);
    var atBase = near(user, base, MENU_AT_PLACE_M);
    var baseIsHome = near(base, home, MENU_AT_PLACE_M);
    var buttons = globalText("TDS_Dash_Buttons").split(",");
    var onDashboard = function (action) { return buttons.indexOf(action) !== -1; };

    // The same test as Depart_Now.js.
    var hasOpenTrip = legs.some(function (leg) {
        var id = (leg && leg.targetEventId) || "";
        var trip = (state.trips || {})[(leg && leg.tripId) || id];
        if (!leg || (trip && (typeof trip.observedArrivalUnix === "number" || trip.lifecycleState === "COMPLETED"))) return false;
        if ((state.completedStops || {}).hasOwnProperty(id) || (state.completedDropins || {}).hasOwnProperty(id)) return false;
        return (parseInt(leg.departUnix, 10) || 0) - nowSec <= MENU_TRIP_HORIZON_SECS;
    });
    // Drive and Pitstop change the first leg. They do nothing on a return, a break,
    // a walk to the car or a drive to a parking place.
    var first = legs[0] || {};
    var firstId = first.targetEventId || "";
    var firstIsEvent = firstId !== "" && firstId !== "MANUAL_RETURN" && !/^(PIT|EOD|REC|PRK)_/.test(firstId);
    var forcedDrive = firstIsEvent && overrides.hasOwnProperty(firstId) && overrides[firstId].mode === "DRIVE";
    var pendingStops = String(first.pendingStopsRaw || "").split(",").some(function (s) { return s; });
    var holds = (parseInt(globalText("TDS_Hold_Until"), 10) || 0) > nowSec;
    var inCar = globalText("Car_Connected") === "true";

    var options = [
        ["⏱️ Depart Now", "TDS_Depart", hasOpenTrip],
        ["🛑 Log a stop", "TDS_Ad-Hoc", pendingStops || !(atHome || atBase)],
        ["⏳ Delay", "TDS_Delay", hasOpenTrip || holds],
        // A second use of Drive Instead removes the choice.
        forcedDrive ? ["↩️ Undo Drive", "TDS_Drive", true] : ["🚗 Drive Instead", "TDS_Drive", firstIsEvent && first.mode !== "DRIVE" && !first.carParked],
        ["🏠 Add Pitstop", "TDS_Pitstop", firstIsEvent && !atBase],
        // Away from home the car can be hard to find, also when it is near.
        ["📍 Find Car", "TDS_Find", car !== "" && !inCar && !((atHome || atBase) && near(user, car, MENU_WITH_CAR_M))],
        ["🧭 Route to Base", "TDS_Return_Base", base !== "" && !atBase && !baseIsHome],
        // With home as the base, the dashboard button for the base is the route home.
        ["🏡 Route Home", "TDS_Return_Home", home !== "" && !atHome && !(baseIsHome && onDashboard("TDS_Return_Base"))],
        [SYNC_LABEL, "TDS_Sync", true]
    ];
    options = options.filter(function (o) { return o[2]; });
    setLocal("menu_actions", JSON.stringify(options.map(function (o) { return [o[0], o[1]]; }))); // the scene shows all of them
    setLocal("menu_options", options.filter(function (o) { return !onDashboard(o[1]); }).map(function (o) { return o[0]; }).join(","));
} catch (e) {
    setLocal("menu_actions", "");
    setLocal("menu_options", SYNC_LABEL);
    flash("Menu Error: " + e.message);
}
})();
