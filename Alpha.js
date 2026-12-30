// TESLA_CONFIG.json (gitignored) overrides device setup; see TESLA_CONFIG.example.json.
// The anchor path Tasker/Tesla/ is the Tasker install root.
var TESLA_CFG = {};
try { TESLA_CFG = JSON.parse(readFile("Tasker/Tesla/TESLA_CONFIG.json") || "{}"); } catch (e) { TESLA_CFG = {}; }
var DATA_ROOT = (TESLA_CFG && typeof TESLA_CFG.dataRoot === "string" && TESLA_CFG.dataRoot) || "Tasker/Tesla/Data/";
// Normalize: a dataRoot without a trailing slash would silently concatenate into
// invalid paths (R4-WARNING on the extraction refactor).
if (DATA_ROOT.charAt(DATA_ROOT.length - 1) !== "/") { DATA_ROOT += "/"; }

// ==========================================
// SCRIPT 1: MONOLITHIC ALPHA ENGINE V18.2
// [V18.2] Repaired Holiday/Leave regex to prevent `#leave` tag conflicts.
// ==========================================

let rawAutoBase = parseFloat(global('Auto_Base_Hours'));
let AUTO_BASE_MIN_HOURS = (!isNaN(rawAutoBase) && rawAutoBase > 0) ? rawAutoBase : 3;

function forceMs(val) {
    let n = parseFloat(val); 
    if (isNaN(n) || n <= 0) return 0;
    return (n < 20000000000) ? Math.floor(n * 1000) : Math.floor(n);
}

function getTodayStr() {
    let d = new Date();
    let mm = (d.getMonth() + 1 < 10 ? '0' : '') + (d.getMonth() + 1);
    let dd = (d.getDate() < 10 ? '0' : '') + d.getDate();
    return d.getFullYear() + "-" + mm + "-" + dd;
}

function getSafeId(idStr, startSecInt) {
    let rawStart = !isNaN(startSecInt) ? Math.floor(startSecInt).toString(36) : "";
    return idStr ? (idStr + "_" + rawStart) : rawStart;
}

// #park:<place> in the description: a parking place that is not the event. The place
// ends at the end of the line, at the next tag, or at an HTML tag.
function parkingPlace(desc) {
    const m = /#park:([^#<\r\n]+)/i.exec(desc.replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&"));
    return m ? m[1].trim() : "";
}

const SECONDS_PER_DAY = 86400;
// 8-day ingest horizon (cutoffMs = fetchStartMs + horizon).
const CUTOFF_LOOKAHEAD_MS = 8 * SECONDS_PER_DAY * 1000;
// Synthetic IN/OUT event duration and the default dropin close-of-day time.
const SYNTHETIC_EVENT_SECS = 60;
const DEFAULT_DROPIN_CLOSE = { h: 23, m: 59, s: 59, ms: 999 };

// INV-0.2: DST-safe LOCAL day-boundary comparison. The device timezone IS the
// configured timezone (no TZ config exists; Gatekeeper already derives its tod
// buckets from local getHours()). JS Date local getters resolve the local day
// exactly — a 23/24/25-hour day still has one unambiguous local midnight — so
// (y, m, d) equality is DST-safe by construction (unlike fixed-second math).
function isSameLocalDay(unixSecA, unixSecB) {
    const dA = new Date(unixSecA * 1000);
    const dB = new Date(unixSecB * 1000);
    return dA.getFullYear() === dB.getFullYear()
        && dA.getMonth() === dB.getMonth()
        && dA.getDate() === dB.getDate();
}

// Bank holidays in England and Wales, worked out from the date so that the rule
// does not depend on a holiday calendar on the phone. One-off holidays are not
// included: a calendar entry with "bank holiday" in its title covers those.
const DOW_MONDAY = 1, DOW_TUESDAY = 2, DOW_FRIDAY = 5;
const DAYS_PER_WEEK = 7;
const GOOD_FRIDAY_OFFSET_DAYS = -2, EASTER_MONDAY_OFFSET_DAYS = 1;

// Easter Sunday (Gregorian calendar, anonymous algorithm).
function easterSunday(year) {
    const a = year % 19, b = Math.floor(year / 100), c = year % 100;
    const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
    const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const n = h + l - 7 * m + 114;
    return new Date(year, Math.floor(n / 31) - 1, (n % 31) + 1);
}

function isBankHoliday(unixSec) {
    const d = new Date(unixSec * 1000);
    const y = d.getFullYear(), month = d.getMonth() + 1, day = d.getDate(), dow = d.getDay();
    const isMonday = dow === DOW_MONDAY;
    // A holiday on a weekend moves to the next free weekday.
    if (month === 1) return day === 1 || (isMonday && (day === 2 || day === 3));
    if (month === 12) return day === 25 || day === 26 || ((day === 27 || day === 28) && (isMonday || dow === DOW_TUESDAY));
    // First and last Monday in May, last Monday in August.
    if (month === 5) return isMonday && (day <= DAYS_PER_WEEK || day > 31 - DAYS_PER_WEEK);
    if (month === 8) return isMonday && day > 31 - DAYS_PER_WEEK;
    const easter = easterSunday(y);
    return [GOOD_FRIDAY_OFFSET_DAYS, EASTER_MONDAY_OFFSET_DAYS].some(function (offset) {
        const e = new Date(y, easter.getMonth(), easter.getDate() + offset);
        return e.getMonth() + 1 === month && e.getDate() === day;
    });
}

// INV-0.2: local midnight of the day containing unixSec (device timezone).
function localDayBoundaryUnix(unixSec) {
    const d = new Date(unixSec * 1000);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000;
}

try {
    let nowSec       = Math.floor(Date.now() / 1000);
    let fetchStartMs = forceMs(global('TIMEMS')); 
    let cutoffMs     = fetchStartMs + CUTOFF_LOOKAHEAD_MS;  

    let mem = {};
    try { mem = JSON.parse(readFile(DATA_ROOT + "TDS_Overrides.json") || "{}"); } catch(e) {
        flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
            component: "Alpha", severity: "warn", code: "OVERRIDES_READ_FAILED", tripId: null, details: { reason: String(e && e.message || e) } }));
    }
    let trimmedEventsRaw = mem['Trimmed_Events'] || "";

    // Phase 5 Slice B (REQ-5CACHE-1): Alpha no longer reads or writes the route
    // / temp caches. The temp rollup (keep-until-event + capped-Welford/outlier
    // commit) moved verbatim into Route_Cache_Manager; Alpha stages the
    // ROLLUP_DUE_TEMP command at the end of this pass and embeds the PRUNE
    // payload so the manager re-stages it for the Override Handler (serial
    // owner chain, mirroring the TDS_State_Command re-stage precedent).

    let lastSyncRaw  = (global('Tesla_Last_Sync') || "").trim();
    let lastSyncUnix = parseInt(lastSyncRaw, 10);
    if (isNaN(lastSyncUnix) || lastSyncUnix <= 0) {
        lastSyncUnix = 0; // legacy date-string or empty value forces a one-time migration
    }
    if (!isSameLocalDay(lastSyncUnix, nowSec)) {
        setGlobal('Tesla_Last_Sync', String(localDayBoundaryUnix(nowSec)));
        setGlobal('Daily_Walk_Meters', "0");
    }

    let diskRaw   = readFile(DATA_ROOT + "Geocode_Cache.json");
    let diskLower = {};
    if (diskRaw && diskRaw.indexOf("%") === -1) {
        try {
            let rawJson = JSON.parse(diskRaw);
            for (let dKey in rawJson) if (rawJson.hasOwnProperty(dKey)) diskLower[dKey.trim().toLowerCase()] = rawJson[dKey];
        } catch(e) {
            flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
                component: "Alpha", severity: "warn", code: "GEOCODE_CACHE_READ_FAILED", tripId: null, details: { reason: String(e && e.message || e) } }));
        }
    }

    let leavePeriods = []; let l = 1;
    while (local('ce_title' + l)) {
        let lt = local('ce_title' + l) || ""; let ld = local('ce_description' + l) || "";
        // [SURGICAL UPGRADE: Holiday vs #leave conflict fix]
        // Strip #leave and #depart before evaluating, and use strict word boundaries
        let holidayTestStr = (lt + " " + ld).replace(/#leave|#depart/gi, "");
        // A public holiday calendar also lists days that are not holidays here
        // (for example Scotland), so isBankHoliday decides those instead.
        const isHolidayCalendar = /\bholidays\b/i.test(local('ce_calendar' + l) || "");
        if (!isHolidayCalendar && /\b(leave|holiday|vacation|oof|out of office)\b/i.test(holidayTestStr)) {
            leavePeriods.push({ start: forceMs(local('ce_start_time' + l)), end: forceMs(local('ce_end_time' + l)) });
        }
        l++;
    }

    // A series that also has a long day on an ordinary weekday is a work rota,
    // whatever its name is. The key is the exact series id.
    const isRotaDay = function (startMs, endMs) {
        const from = Math.floor(startMs / 1000), to = Math.floor(endMs / 1000);
        return to - from >= AUTO_BASE_MIN_HOURS * 3600 && isSameLocalDay(from, to);
    };
    const rotaSeries = {};
    for (let k = 1; local('ce_title' + k); k++) {
        const seriesId = (local('ce_event_id' + k) || "").trim();
        const from = forceMs(local('ce_start_time' + k));
        const dow = new Date(from).getDay();
        const isWeekday = dow >= DOW_MONDAY && dow <= DOW_FRIDAY;
        if (seriesId && isWeekday && !isBankHoliday(Math.floor(from / 1000)) && isRotaDay(from, forceMs(local('ce_end_time' + k)))) rotaSeries["s:" + seriesId] = true;
    }

    let validEvents    = []; let baseStr        = "";
    let missingLocs    = {}; let orphanedTravel = [];
    let whitelistMap   = {}; let i              = 1;

    let autoBaseMinMs  = AUTO_BASE_MIN_HOURS * 3600000;

    while (local('ce_title' + i)) {
        let title   = local('ce_title' + i) || "Untitled"; let rawId      = local('ce_event_id' + i);
        let desc    = local('ce_description' + i) || "";   let startMs = forceMs(local('ce_start_time' + i));
        let endMs   = forceMs(local('ce_end_time' + i));   let rawLoc  = local('ce_location' + i) || "";
        let cal     = local('ce_calendar' + i) || "";

        if (!rawId || startMs === 0 || startMs > cutoffMs) { i++; continue; }

        let startSecInt = Math.floor(startMs / 1000);
        let id          = getSafeId(rawId.trim(), startSecInt); 

        title = title.replace(/[~|]/g, "").trim();
        desc = desc.replace(/[~|]/g, "").trim();
        let loc = rawLoc.replace(/[~|]/g, "").trim();

        if (/tesla.*departures/i.test(cal)) {
            orphanedTravel.push(rawId); 
            i++; continue;
        }

        let fullText = (title + " " + desc).toLowerCase();
        let isDropin = /(#dropin)/i.test(fullText);
        let isPriority = /(#essential)/i.test(fullText);
        
        let expireSec = 0;

        if (isDropin) {
            let closeMatch = fullText.match(/#close:(\d{1,2}):?(\d{2})/i);
            if (closeMatch) {
                let closeD = new Date(startMs);
                closeD.setHours(parseInt(closeMatch[1], 10), parseInt(closeMatch[2], 10), 0, 0);
                expireSec = Math.floor(closeD.getTime() / 1000);
            } else {
                let midnightD = new Date(startMs);
                midnightD.setHours(DEFAULT_DROPIN_CLOSE.h, DEFAULT_DROPIN_CLOSE.m, DEFAULT_DROPIN_CLOSE.s, DEFAULT_DROPIN_CLOSE.ms);
                expireSec = Math.floor(midnightD.getTime() / 1000);
            }
            if (nowSec >= expireSec) { i++; continue; }
        } else {
            if (endMs <= fetchStartMs) { i++; continue; }
        }

        let rawAd    = local('ce_all_day' + i) || local('ce_allday' + i) || "";
        let isAllDay = (rawAd.toString().toLowerCase() === "true" || rawAd.toString() === "1") ? "true" : "false";
        let isBlank  = (!loc || loc.indexOf('%') === 0 || loc.toLowerCase() === "none" || loc.toLowerCase() === "no location");

        let bEndSec = Math.floor(endMs / 1000);
        if (trimmedEventsRaw.length > 5) {
            let tRows = trimmedEventsRaw.split(",");
            for (let t = 0; t < tRows.length; t++) {
                let tp = tRows[t].split("~");
                if ((tp[0] === id || tp[0] === (id + "_OUT")) && !isNaN(parseInt(tp[1], 10))) {
                    bEndSec = Math.min(bEndSec, parseInt(tp[1], 10));
                }
            }
        }

        // This check comes before the stay check: a work day of AUTO_BASE_MIN_HOURS
        // or more is a stay. #onduty keeps a shift on a day off. #essential does not:
        // it only stops the planner from dropping an event when time is short.
        let skipWork = "";
        if (!/#onduty\b/i.test(fullText)) {
            const inWorkCalendar = /Work/i.test(cal);
            if (inWorkCalendar && leavePeriods.some(function (p) { return startMs >= p.start && startMs < p.end; })) skipWork = "leave";
            else if (isBankHoliday(startSecInt)) {
                const isRota = rotaSeries["s:" + rawId.trim()] === true && isRotaDay(startMs, endMs);
                if (inWorkCalendar || isRota || /\bwork\b/i.test(title + " " + loc) || /#work\b/i.test(desc)) skipWork = "bank holiday";
                // Name the calendar, so that the log shows why the event was not work.
                else flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
                    component: "Alpha", severity: "info", code: "BANK_HOLIDAY_EVENT_KEPT", tripId: id, details: { calendar: cal } }));
            }
        }
        if (skipWork) {
            flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
                component: "Alpha", severity: "info", code: "WORK_SKIPPED_DAY_OFF", tripId: id, details: { reason: skipWork } }));
            i++; continue;
        }

        const park = parkingPlace(desc);
        // Finaliser gives the coordinates, after the lookup of an unknown place.
        const noteParking = function () { if (park && !diskLower[park.toLowerCase()]) missingLocs[park.toLowerCase()] = park; };

        let durationMs = (bEndSec * 1000) - startMs; 
        let isManualBase = /(#base|#stay|hotel|airbnb)/i.test(fullText);
        let isAutoBase = (durationMs >= autoBaseMinMs && isAllDay !== "true"); 

        if (isManualBase || isAutoBase) {
            let hasCharge = /(#charge|charging)/i.test(fullText) ? "true" : "false";
            if (!isBlank) {
                let cleanKey = loc.toLowerCase();
                let resolvedCoords = diskLower[cleanKey] || "0,0";
                if (resolvedCoords === "0,0") missingLocs[cleanKey] = loc;
                noteParking();
                
                baseStr += (baseStr.length > 0 ? "|" : "") + startSecInt + "~" + bEndSec + "~" + resolvedCoords + "~" + hasCharge + "~" + title + "~" + loc + "~" + id + (park ? "~" + park : "");
                
                if (isAllDay !== "true") {
                    const firstMarker = validEvents.length;
                    whitelistMap[id + "_IN"] = true;
                    whitelistMap[id + "_OUT"] = true;
                    
                    validEvents.push({
                        "id": id + "_IN", "desc": desc, "title": "Start: " + title,
                        "start": startSecInt, "end": startSecInt + SYNTHETIC_EVENT_SECS,     
                        "loc": loc, "coords": resolvedCoords,
                        "deadline": bEndSec,
                        "isEssential": isPriority 
                    });
                    
                    if (bEndSec <= cutoffMs) {
                        validEvents.push({
                            "id": id + "_OUT", "desc": desc, "title": "End: " + title,
                            "start": bEndSec - SYNTHETIC_EVENT_SECS, "end": bEndSec,     
                            "loc": loc, "coords": resolvedCoords,
                            "deadline": bEndSec,
                            "isEssential": isPriority 
                        });
                    }
                    if (park) validEvents.slice(firstMarker).forEach(function (e) { e.park = park; });
                }
            }
            i++; continue; 
        }

        if (isAllDay === "true" || isBlank) { i++; continue; }

        let cleanKey       = loc.toLowerCase();
        let resolvedCoords = diskLower[cleanKey] || "0,0";
        if (resolvedCoords === "0,0") missingLocs[cleanKey] = loc; 
        noteParking();

        whitelistMap[id] = true; 

        let evObj = {
            "id": id, "desc": desc, "title": title,
            "start": startSecInt, "end": bEndSec,     
            "loc": loc, "coords": resolvedCoords,
            "isEssential": isPriority 
        };

        if (park) evObj.park = park;

        if (isDropin) {
            evObj.isDropin = true;
            evObj.duration = bEndSec - startSecInt;
            evObj.deadline = expireSec;
            
            let openMatch = fullText.match(/#open:(\d{1,2}):?(\d{2})/i);
            if (openMatch) evObj.open = openMatch[1] + ":" + openMatch[2];
            
            let closeMatch = fullText.match(/#close:(\d{1,2}):?(\d{2})/i);
            if (closeMatch) evObj.close = closeMatch[1] + ":" + closeMatch[2];
            
            let orderMatch = fullText.match(/#dropin:(\d+)/i);
            if (orderMatch) evObj.dropinOrder = parseInt(orderMatch[1], 10);
        }

        validEvents.push(evObj);
        i++;
    }

    validEvents.sort(function(a, b) { return a.start - b.start; });

    let fetchList = [];
    for (let mKey in missingLocs) if (missingLocs.hasOwnProperty(mKey)) fetchList.push(missingLocs[mKey]);

    let adHocRaw = global('AdHoc_Base') || "";
    if (adHocRaw.indexOf("%") !== 0 && adHocRaw.trim() !== "") baseStr = adHocRaw + (baseStr.length > 0 ? "|" + baseStr : "");

    // D1 (RULE-8C): Alpha no longer writes TDS_Overrides.json — the Override
    // Handler is the sole writer. Alpha stages a PRUNE command so the handler
    // prunes eventOverrides and the global transient memories with today's
    // whitelist. The OVR top-level memory arrays stay as untouched projections;
    // Compiler/Finaliser still read them until Slice E removes those reads.
    // Phase 5 Slice B (REQ-5CACHE-1): the PRUNE payload now travels embedded in
    // the ROLLUP_DUE_TEMP command; Route_Cache_Manager runs the rollup (sole
    // writer of the caches) and re-stages PRUNE for the Override Handler.
    setLocal('par1', 'ROLLUP_DUE_TEMP');
    setLocal('par2', JSON.stringify({ nowSec: nowSec, prune: { nowSec: nowSec, whitelistMap: whitelistMap } }));

    setLocal('tds_temp_json', JSON.stringify(validEvents));
    setLocal('raw_base_data', baseStr);
    setLocal('locs_to_fetch', fetchList.join("^^"));
    setLocal('orphaned_travel_ids', orphanedTravel.join("|"));
    // Phase 2 RULE-8A: Alpha no longer clears the live master files.
    // Generation_Publisher owns all writes to TDS_Master.* and Itin_Master.*.

} catch(e) { 
    flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
        component: "Alpha", severity: "error", code: "ALPHA_CRASH", tripId: null, details: { message: String(e && e.message || e) } })); 
}
