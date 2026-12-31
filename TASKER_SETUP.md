# Tasker Framework Setup — Tesla Scheduler

How to build the Tasker task loop around the Tesla scheduler scripts so the
serial handoff chain works on-device. This is the deployment companion to the
scripts in this repo. It does NOT change any script; it wires the framework.

> Environment: Tasker on Android, JavaScriptlet (JSlet) actions. No Node, no
> npm, no require/module.exports — scripts are standalone and communicate
> ONLY through Tasker locals/globals and the JSON data files.

---

## 1. File layout on the device

Copy the repo's production scripts to the device. Two trees:

| Path (device) | Content |
|---|---|
| `Tasker/Tesla/Scripts/*.js` | All production scripts (Alpha, Cluster_Builder, Compiler, Sandbox_Engine, Finaliser, Geocode_Updater, Battery_Logger, Generation_Publisher, TDS_State_Command, Trip_State_Reducer, Override_Handler, Route_Cache_Manager, Gatekeeper, API_JSON_Build, API_Parser, Dispatcher, Dashboard, Appender, Override_Injector, Return_to_Base, Depart_Now, Unlock, Stop_Logger, TDS_Helper, Default) |
| `Tasker/Tesla/TESLA_CONFIG.json` | Per-device setup constants (`dataRoot`). **Gitignored** — copy from the committed `TESLA_CONFIG.example.json`; scripts fall back to `Tasker/Tesla/Data/` when absent |
| `Tasker/Tesla/Data/` | JSON data files (see §5 bootstrap) |

Every script loads `TESLA_CONFIG.json` at entry (anchor `Tasker/Tesla/` is the install root) and resolves all data paths from `dataRoot`. Every script is registered as a Tasker **JavaScriptlet** action whose *File*
points to the matching `Tasker/Tesla/Scripts/<script>.js`. Do NOT paste code into the
action — always reference the file so the checked-in code is what runs.

**Quiet logs.** The scripts report each event with `flash()` as one line of JSON, so a planning pass shows many toasts. The wrapper can give a script its own `flash`: write the JSON lines to `Data/TDS_Log.txt`, and show only severity `error` and plain text. Clear the file at the start of each sync.

**Shared log.** `Log_Export.js` writes `Tasker/Tesla/Share/Sync_Log.txt` from `Data/TDS_Log.txt` at the start and end of each sync. The export holds only the values that the script names: codes, counts, fixed reasons, and seconds from the start of the sync. It holds no places, titles, calendar names, event ids, dates or trip times. Share only the `Share` folder with a computer. Never share `Data`: it holds locations and calendar events.

**Days off.** Alpha does not plan work on a bank holiday in England and Wales, or during leave. Bank holidays are calculated, so the phone needs no holiday calendar. An event is work when its calendar name contains `Work`. On a bank holiday, these also count: the word `work` in the title or location, `#work` in the description, and a series that has a day of `Auto_Base_Hours` or more on another weekday in the next 8 days. Leave applies only to the `Work` calendar. Put `#onduty` in an event to keep a shift on a day off. `#essential` does not keep it. The log event `BANK_HOLIDAY_EVENT_KEPT` gives the calendar name of an event that did not count as work.

**Out of the car.** While the user is away from the base and `%Car_Connected` is not `true`, the first leg waits until the next event needs it (JIT). When the car connects, the drive to that event starts at once. A walk gets no planned break at the base before an event on the same day; the plan adds it when the car connects. A return with no fixed time (no later event today) starts "now" on every pass: while the car is not connected, it syncs each hour, not every 10 minutes, and does not start the climate. A geofence exit still starts a sync at once.

**Route during a sync.** A sync plans several days, one leg at a time. The planning task stores the pass id in `%TDS_Open_Pass`, and the sync task clears it before the last Dispatcher run. While it is set, the itinerary holds only a part of the plan. If `%Car_Connected` is `true`, the planning task runs the Dispatcher after each leg until `%TDS_Nav_Pass` equals the pass id. The Dispatcher then sends only the route, and only when a later leg shows that no other stop joins it. A route that can still grow waits, because the car would get its stops twice and in the wrong order.

**Dashboard during a sync.** After the first published leg, the planning task runs `Proc_Render_Dashboard`. The Dashboard marks the plan with "⏳ INTERIM", gives no battery warning, and sets `%TDS_Dash_Pass` to the pass id, so this occurs once for each sync. The sync task shows the full plan at the end.

**Dashboard scene.** A tap on the notification sends `TDS_Menu`. `UI_Action_Router` sets `%dash_view` to `scene` and runs `Dashboard.js`, `Menu_Options.js` and `Dashboard_Scene.js`. It shows `%scene_json` with the action Show Scene v2 (Tasker 6.7 or later). With `%dash_view` set, the Dashboard does not change `%TDS_Dash_Pass`, `%TDS_Dash_Buttons` or `%TDS_Next_Dash_Refresh`. Each button of the scene sends its `TDS_*` command and closes the scene. The scene shows the plan at the time of the tap, and it does not refresh while it is open. If there is no layout or the action fails, the task shows the list with `%menu_options`, and the log has `SCENE_BUILD_FAILED` or `SCENE_NOT_SHOWN`. The buttons are a Box with a Text, because the Button component showed no text on the phone (6.8.2-beta).

**Next trip on the notification.** The notification shows only the next trip, with all its steps. The next leg is a step of the same trip when the stay before it is 45 minutes or less, or when it follows a drive to a parking place. Each step shows the arrival, travel time, distance, start and address.

**Change a trip.** A tap on a trip in the scene sends `TDS_Trip|<event id>`, and `Dashboard_Scene.js` builds the screen of that trip. A change sends `TDS_Change|<override key>|<event id>`. `UI_Action_Router` gives both parts to `Proc_Override_Injector`, then starts a sync. The same change again removes it. A skipped trip stays in the list "Skipped" of the scene until its end time. `UI_Action_Router` runs with the collision handling "Run Both Together", because a tap in a scene can come while the task still shows it.

**Late departure.** If the user stays longer than planned, the trip home is overdue when the car connects. While `%Car_Connected` is `true` and the user is more than 200 m from the target, a late drive ranks before a future trip. A late trip home is sent to the car until its relevance deadline. Clear `%Tesla_Last_Nav` when the car's Bluetooth disconnects (not for a short interruption). If it is not cleared, the route home is not sent when an earlier sync sent the same route, for example on arrival at an event that ends within the hour.

**During an event.** While the user is at an event, it ends at its calendar time. If the user accepted a late start and moved the end, the end counts from the observed arrival, not from the time of the sync.

**After an event.** An event is complete when a sync found the user within 200 m of it (from 30 minutes before the start) and a later sync finds the user at home. The plan then drops the event, and a long event is no longer a base to return to. A stay with a night still ahead is not dropped. From home, the plan also drops an event of one hour or more that is in progress and ends before the user can arrive; `#essential`, `#late` or an accepted lateness keeps it. Log codes: `ATTENDED_EVENT_COMPLETED`, `ENDED_EVENT_NOT_PLANNED`.

**No answer from the car.** Tasker leaves the variable name (for example `%latitude,%longitude`) in place of a missing value. Do not store that in `%Car_Loc`, `%User_Loc` or `%Car_Battery`: keep the last known value. When the car's Bluetooth disconnects, store the phone location in `%Car_Loc`, or clear it when there is no fix. The car can be underground, where only the phone knows the position. Let the location and vehicle actions continue after an error.

**Battery estimate.** `Dashboard.js` reads `%Car_Battery`, `%Car_Charge_Limit` (percent), `%Max_Range` and `%Home_Charge_Rate` (range units for each hour; default 25 miles or 40 km, a 7 kW charger). It goes through all car legs. A stay at a charger adds only the range that its length permits. A night away from a charger, or a stretch that the car cannot complete, gets its own lines in `%ui_sub` and `%ui_batt_alert`.

**Battery measurement.** After each read of the car, run `Battery_Logger.js` in the same task, while the car values (`%usable_battery_level`, `%odometer`, `%outside_temp`, `%sentry_mode`, `%climate_on`, `%charging_state`, `%charge_energy_added`) exist. It adds no read of the car. When the car's Bluetooth stays disconnected, store the time in `%Car_Parked_At` (seconds). The script joins the readings into drives, waits and charges in `Data/TDS_Battery_Log.json`, keeps them for 120 days, and does not change the battery estimate. Once a week it writes `BATTERY_USE_REPORT` to the log: the use for each 100 distance units, and for each day parked with Sentry on and off. The log event `BATTERY_READING_MISSING` means that the car gave no battery level or no odometer.

**Variable write-back.** Tasker imports every existing task variable into a script and exports it again when the script ends. A plain `setLocal()` on a variable that already exists can therefore be lost, and a top-level lower-case `var` replaces the task variable with the same name (for example a loop variable). In the planning loop this repeats one leg without end. Run each script through a wrapper that also updates the imported copy, or clear every output variable before the action. Numbered variables arrive as one array (`%par1` and `%par2` are `par[0]` and `par[1]`), so the wrapper must update the array item too. If it does not, every command that a script stages in `%par1` over a task parameter is lost: the log then shows `STALE_API_RESPONSE_DISCARDED` for each route and no `ROUTE_REQUEST_REGISTERED`. Use a direct `eval`: code from `new Function` cannot see `global()` and the other Tasker functions.

```js
(function () {
  var putBoth = function (putName, putValue) {
    setLocal(putName, putValue);
    if (eval('typeof ' + putName) === 'string') eval(putName + ' = String(putValue)');
  };
  (function (setLocal) { eval(readFile('Tasker/Tesla/Scripts/Alpha.js')); })(putBoth);
})();
```

Recommended JSlet action options: *Continue Task After Error* ON, *Local*
scope for `local()`, *Global* for `global()` (defaults). The scripts use
`flash()` for structured JSON logs — keep notifications enabled for
diagnostics.

---

## 2. The core concept: staged serial commands

Cross-script communication is entirely variable staging. Two locals carry the
"current command envelope":

| Local | Meaning |
|---|---|
| `%par1` | Command name (e.g. `REDUCER_BATCH`) or JSON payload (publish candidate) |
| `%par2` | JSON payload of the command |

The universal rule: **each task action consumes what the previous action
staged, and stages what the next action consumes.** Nothing else shares state
except the globals table (§3) and the JSON data files (§5, one writer each).

The router: **TDS_State_Command.js** reads `%par1`/`%par2` at entry, validates
against its exact command table, sets `%tds_state_owner`, and re-stages
`%par1`/`%par2` (with any re-minted ids) so the **next** task action runs the
owner script (Trip_State_Reducer / Override_Handler / Manual_Action_Handler /
Generation_Publisher). That is why every routed command needs exactly two
actions in the task: the router, then the owner.

---

## 3. Task action chain (the serial loop)

One task (or a chain of tasks) running these JSlet actions **in this order**
reproduces the harness `serialMode` behavior exactly. Each line lists the
action, what it consumes, and what it stages.

### 3.1 Planning pass (Cluster_Builder / Sandbox / Compiler)

Code-verified order — the Compiler consumes the **Sandbox's** `%block_queue`
(typed rows); it does NOT consume `%tds_temp_json`. The exact per-block,
per-leg loop including the API chain lives in `TASKER_PLANNING_TASK.md`;
this section is the summary chain.

```
1. Alpha.js
   consumes: calendar/event inputs, %User_Loc, %User_At_Base, %TDS_Previous_Loc
   stages:   %tds_temp_json (event candidates), %raw_base_data
2. Cluster_Builder.js (+ cluster chain)
   groups consecutive dropins into clusters (per %cluster_idx, %cluster_eof);
   the chain Gatekeeper → API_JSON_Build → HTTP → API_Parser →
   Route_Cache_Manager → TDS_State_Command enqueues ENQUEUE_REORDER so the
   next publish applies the optimized dropin order
3. Finaliser.js → Generation_Publisher.js
   publishes the calendar events into a committed generation (the Sandbox
   simulates from the committed master); router + reducer reconcile
4. Sandbox_Engine.js
   consumes: %idx, %virtual_loc/%virtual_time/%vcar_loc, committed master,
             route/temp/order caches (read-only), reducer observations
   stages:   %block_queue = typed queue envelope {schemaVersion,rows,eof,
             skipIdxUntil,stepConflict,notifications},
             %par1 = REDUCER_BATCH / %par2 = {generationId, commands:[...]}
5. TDS_State_Command.js → Trip_State_Reducer.js
   deliver the Sandbox's reducer batch
6. Per leg: Gatekeeper → (API chain) → %api_duration_secs/%api_distance_miles
7. Compiler.js
   consumes: %block_queue (the Sandbox's typed rows), %api_duration_secs,
             %api_distance_miles, %api_transit_steps, committed master/itinerary
   stages:   %par1 = publish candidate (itinerary grows: reads the committed
             itinerary and appends), %cal_title_out/%cal_start_out/%cal_end_out
8. Generation_Publisher.js → router → reducer (publish + reconcile)
9. Repeat 4–8 per block until eof; calendar feedback from the accumulated
   cal_*_out locals
```

### 3.2 Publication pass (Finaliser)

```
1. Finaliser.js
   consumes: %tds_temp_json, %raw_base_data, %User_Loc, %User_At_Base,
             %TDS_Previous_Loc, %TDS_Active_Generation, %AdHoc_Base
   stages:   %par1 = publish candidate JSON            (primary-last, mid-chain rule)
             %tds_obs_batch_par1 = OBSERVATION_BATCH   (only when valid observations)
             %tds_obs_batch_par2 = JSON [{command,payload}, ...] (COMPLETE_DROPIN/OBSERVE_ARRIVAL)
             %tds_release_par1/%tds_release_par2 = RELEASE or SESSION_CLOSE (only when an ACTIVE session exists)
             %next_geo_coords, %next_geo_title, %active_geofences
   writes:   Tasker/Tesla/Data/TDS_Base_Geocodes.txt (when changed)
2. Generation_Publisher.js
   consumes: %par1 (candidate), %tds_obs_batch_par2 (observations)
   writes:   TDS_Run_Manifest.json, TDS_Master.*, Itin_Master.* (sole publisher)
   stages:   %TDS_Active_Generation = new genId (global)
             %par1 = REDUCER_BATCH or RECONCILE_GENERATION
             %par2 = the merged envelope [RECONCILE_GENERATION, ...obs]
                     (observations re-stamped to the new genId; 31-obs cap)
             clears %tds_obs_batch_par1/%tds_obs_batch_par2 (consume)
3. TDS_State_Command.js
   consumes: %par1/%par2 (the post-publish envelope)
   stages:   %tds_state_owner, re-staged %par1/%par2
4. Trip_State_Reducer.js
   consumes: %par1/%par2; applies RECONCILE_GENERATION then every observation
             in order; logs REDUCER_BATCH_DELIVERED (count, applied, skipped)
5. Release consumption (ONLY if %tds_release_par1 is set):
   a. Variable Set: %par1 = %tds_release_par1
   b. Variable Set: %par2 = %tds_release_par2
   c. TDS_State_Command.js  → routes RELEASE/SESSION_CLOSE
   d. Manual_Action_Handler (via the router's owner staging in TDS_State_Command)
   e. Variable Set: %tds_release_par1 = (empty), %tds_release_par2 = (empty)
```

Do NOT reorder: `%par1` must stay the publish candidate through step 1–2
(SCN-6FU-9); observations ride the dedicated locals, never `%par1`.

### 3.3 Manual action adapters (each is a separate entry task)

| Adapter | Stages (%par1 / %par2) | Router owner |
|---|---|---|
| Depart_Now.js | `DEPART_NOW` (+ batch observations via REDUCER_BATCH) | Trip_State_Reducer |
| Return_to_Base.js | `RETURN_TO_BASE` (policy + metrics) | Trip_State_Reducer (+ SESSION_OPEN staged) |
| Unlock.js | `RELEASE` (only when TDS_Manual_Return_Completed) | Manual_Action_Handler |
| Stop_Logger.js | `COMPLETE_STOP` | Trip_State_Reducer |
| Appender.js / Override_Injector.js | typed command adapters | — |

Each manual task is: JSlet(adapter) → TDS_State_Command.js → owner script.
The adapters never write data files — they only stage commands.

### 3.4 API chain (route requests / responses)

```
Gatekeeper.js → API_JSON_Build.js (stamps correlation {generationId,clusterId,
requestId} via REQUEST_STATE_REGISTER, never leaks into the wire payload)
  → HTTP request action (Tasker) → response → API_Parser.js
API_Parser.js consumes the {correlation, response} callback envelope; stale or
raw responses are discarded (STALE_API_RESPONSE_DISCARDED); cache writes go
through Route_Cache_Manager only.
```

---

## 4. Variables

### 4.1 Globals

| Global | Set by | Read by | Notes |
|---|---|---|---|
| `%TDS_Active_Generation` | Generation_Publisher | Finaliser, Sandbox, Compiler, Gatekeeper, API builder, adapters | genId `gen:<unix10>:<hex4>`; must never be the fallback |
| `%User_At_Base` | Tasker (location profile) | Finaliser, Compiler, Sandbox, Dispatcher | `true`/`false` |
| `%User_Loc` | Tasker (location) | Finaliser, Sandbox, Dispatcher, Dashboard | `lat,lon` |
| `%TDS_Previous_Loc` | Tasker (previous location) | Finaliser (spatial departure/arrival) | `lat,lon` |
| `%AdHoc_Base` | Tasker/user | Finaliser | optional ad-hoc base, `lat,lon` |
| `%TDS_Manual_Return_Completed` | Trip_State_Reducer (projection) | Unlock, Finaliser (release decision) | set on successful COMPLETE_TRIP |

### 4.2 Handoff locals (per task scope — MUST survive action boundaries)

| Local | Written by | Consumed by |
|---|---|---|
| `%par1`, `%par2` | every stager | next action (router or owner) |
| `%tds_state_owner` | TDS_State_Command | task flow (which owner runs next) |
| `%tds_obs_batch_par1/par2` | Finaliser | Generation_Publisher (merge + clear) |
| `%tds_release_par1/par2` | Finaliser | release consumption (copy to %par1/%par2) |
| `%block_queue` | Compiler, Sandbox | Tasker (notifications/blocking) |
| `%tds_temp_json`, `%raw_base_data` | Alpha | Compiler/Finaliser |
| `%next_geo_coords`, `%next_geo_title`, `%active_geofences` | Finaliser | Tasker geofence/profile logic |
| `%return_value` | every script | diagnostics |
| `%tds_consume_par1/par2` | API_Parser mid-chain save/restore | staged cache commands |

Tasker limitation: locals set by one JSlet action are visible to the next
action of the same task (same task scope). Keep the whole chain in ONE task
(or chain tasks with the same scope) — this is exactly what the
`tds_release_par1/par2` and `tds_obs_batch_par1/par2` persistence check
verifies on-device (§8).

---

## 5. Data bootstrap (Tasker/Tesla/Data/)

Create before first run:

| File | Initial content | Sole writer |
|---|---|---|
| `TDS_Run_Manifest.json` | `{"schemaVersion":1,"activeGeneration":null,"manifestSchemaVersion":2}` | Generation_Publisher |
| `TDS_Master.json` | `[]` | Generation_Publisher |
| `Itin_Master.json` | `[]` | Generation_Publisher |
| `TDS_Trip_State.json` | `{"schemaVersion":1,"revision":0,"generationId":"","currentOrigin":"PLANNED","currentPlanningDay":"","userAtBase":false,"baseArrivalUnix":null,"latenessHalt":false,"currentStatus":"","manualReturnCompleted":false,"trips":{},"stops":{},"completedDropins":{},"manualSessions":{}}` | Trip_State_Reducer |
| `TDS_Overrides.json` | `{"schemaVersion":2,"eventOverrides":{},"seriesPreferences":{}}` | Override_Handler |
| `TDS_Routine_Preferences.json` | `{"schemaVersion":2,"seriesPreferences":{}}` | Override_Handler |
| `TDS_Action_Sessions.json` | `{"schemaVersion":1,"sessions":{}}` | Manual_Action_Handler (TDS_State_Command) |
| `TDS_Manual_Trips.json` | `{"schemaVersion":1,"trips":{}}` | Manual_Action_Handler |
| `TDS_Action_Lock.json` | `{}` | Manual_Action_Handler (legacy projection) |
| `TDS_Reorder_Commands.json` | `[]` | TDS_State_Command enqueues; Generation_Publisher drains/clears |
| `TDS_Route_Cache.json`, `Temp_Route_Cache.json`, `TDS_Order_Cache.json` | `{"schemaVersion":1,"entries":{}}`. Do not create one while its legacy `.txt` file (`RouteCache.txt`, `Temp_Route_Cache.txt`, `TDS_Order_Cache.txt`) exists: the text is migrated only when the JSON is absent | Route_Cache_Manager |
| `Pending_Compiler.json` | `[]` | Compiler |
| `TDS_Route_Request_State.json` | `{}` | Route_Cache_Manager (REQUEST_STATE_*) |
| `TDS_Base_Geocodes.txt` | `none` | Finaliser |
| `Geocode_Cache.json` | `{}` | Geocode_Updater |
| `TDS_Battery_Log.json` | do not create it | Battery_Logger |

Never hand-edit these after first run — the single-writer contract applies.
When in doubt, DELETE the file and let the owner recreate it.

---

## 5a. Separate parking place

Put `#park:<place>` in the description of a calendar event or a stay, for example
`#park:DY7 6HL`. The place is a postcode, an address or a name, on one line.

- The car drives to the parking place. A second leg goes from there to the event.
- Each return to a stay uses its parking place. A charger of the stay is at the parking place.
- If Google does not find the place, the plan goes to the event, and the log shows
  `PARKING_PLACE_UNRESOLVED`.

---

## 6. Triggers / profiles (device-specific)

The scheduler has no built-in clock; Tasker profiles drive passes:

| Profile | Purpose |
|---|---|
| Time profile (e.g. 04:00 daily) | Planning pass: Alpha → Compiler → Sandbox chain (§3.1) |
| Location change / base enter-leave | Publication pass: Finaliser chain (§3.2); sets %User_At_Base/%User_Loc/%TDS_Previous_Loc BEFORE the chain |
| Manual task shortcuts (home screen / notification) | Depart_Now, Return_to_Base, Unlock, Stop_Logger (§3.3) |
| HTTP response received | API_Parser callback (§3.4) |

Set the location globals (and `%TDS_Previous_Loc` = the previous reading)
before invoking Finaliser — its spatial departure/arrival logic depends on
both current and previous coordinates.

---

## 7. Operational rules (from AGENTS.md, enforced by the loop)

1. **One writer per resource** — the tables in §5 are absolute. A script
   caught writing another owner's file is a bug.
2. **Mid-chain rule** — during publication, `%par1` stays the publish
   candidate until Generation_Publisher consumes it; the release chain and
   observation batch ride dedicated locals.
3. **No zero-duration legs, no unbounded conditions, no negative-gap loops** —
   the scripts enforce these; the framework must NOT add polling loops that
   re-run a pass on a past departure (idle sync is the fallback).
4. **Structured logs** — every rejection/significant transition flashes JSON
   with `timestamp, generationId, component, severity, code, tripId, details`.
   Required codes: `REDUCER_BATCH_DELIVERED`, `BATCH_ENVELOPE_REJECTED`,
   `BATCH_SUBCOMMAND_REJECTED`, `OBS_BATCH_FLUSH_SKIPPED`,
   `OBS_BATCH_TRUNCATED`, `OBS_BATCH_MERGED`, `STALE_API_RESPONSE_DISCARDED`,
   `GENERATION_VALIDATION_FAILED`, `FUTURE_TRIP_NOT_DUE`, and the rest of the
   AGENTS.md list.
5. **JSlet error containment** — with Continue Task After Error ON, a crash
   flashes `JS Crash: <message>`; the task continues to the next action.
   Check the flash log and `%return_value` when diagnosing.

---

## 8. First-run verification (on-device checklist)

Before trusting the loop in production, run the smoke sequence:

1. **Bootstrap** (§5) and copy scripts (§1); set the globals (§4.1).
2. **Planning pass smoke**: trigger the time profile. Verify `%par1` ends as
   `REDUCER_BATCH` (or `RECONCILE_GENERATION` with no observations), the
   reducer ran (TDS_Trip_State.json `revision` bumped), and
   `REDUCER_BATCH_DELIVERED` flashed with applied counts.
3. **Publication pass smoke** (the tds_obs_batch persistence check):
   a. After the Finaliser action (before Publisher): `%tds_obs_batch_par1`
      must read `OBSERVATION_BATCH` and `%tds_obs_batch_par2` the JSON array
      — the locals MUST survive the action boundary.
   b. After Generation_Publisher: both locals cleared, `%par1` =
      `REDUCER_BATCH`, `%TDS_Active_Generation` updated.
   c. After the router+reducer: `completedDropins.<id>` /
      `trips.<id>.observedArrivalUnix` in TDS_Trip_State.json,
      `REDUCER_BATCH_DELIVERED` count=3 applied=3 skipped=0.
   d. Negative: with `%TDS_Active_Generation` empty, an observation pass
      flashes `OBS_BATCH_FLUSH_SKIPPED` (with tripId) and stages no envelope.
4. **Release smoke**: with an ACTIVE session, after the Finaliser pass
   `%tds_release_par1` = `RELEASE` (or `SESSION_CLOSE`); after the release
   consumption actions the session/lock state clears and `%tds_release_*`
   are empty.
5. **Manual action smoke**: Depart_Now/Return_to_Base/Unlock/Stop_Logger each
   route through TDS_State_Command to the right owner (watch
   `STATE_COMMAND_ROUTED` + `%tds_state_owner`).

If step 3a fails (locals empty between actions), the staged-locals mechanism
is broken on-device: report back — the migration's whole premise is that
`tds_release_*`-style locals persist across actions in one task scope.

---

## 9. What this plan deliberately does NOT do

- No third handoff slot / no task-loop rewiring for the observation batch
  (D5 decision: the Publisher merge rides the existing action order).
- No new triggers, no alarm/notification UI — device-specific concerns are
  left to the Tasker setup; the scripts only stage `%block_queue` and flash
  structured logs.
- No polling: passes fire on profiles, never on tight loops.
