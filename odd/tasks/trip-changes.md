# Next trip on the notification, and changes to a trip from the scene

Objective: the notification gives full information about the next trip only. A tap on a trip in the scene opens its changes.
Branch `feat/trip-changes` from `feat/dashboard-scene`. Merge it after that branch. Tests: `node harness/test_trip_changes.js`.
Status: **done: built 31/12/2026, phone check passed 01/01/2027**.

Threat model: a tap on an old screen must change the trip that it shows, not the trip that now has the same position. Hostile
calendar text must not break the layout. Other attacks are out of scope.

## Specs

- **S1 Next trip only.** The notification shows only "that first trip, which may be multi-step". Later trips are in the scene.
  (Assumption) The steps are one trip when the stay between them is 45 minutes or less, the same rule as the car's route. A
  drive to a parking place always belongs to the leg after it.
- **S2 More information.** Each step shows the arrival time, the travel time and the distance. A step to an event also shows the
  start time and the address. A transit step shows its connections. The battery lines and the buttons stay.
- **S3 Tap a trip.** A tap on a card opens a screen with the details of that trip and its changes. A return or an end of the day
  has no changes. A drive to a parking place, a walk to the car and a break before an event open the event that they serve.
- **S4 Changes (assumption: those that the planner already supports).** Walk, transit, lift or drive; add or remove a pitstop
  before the event; skip the trip. A change that is already set shows as "Undo". Each change starts a sync.
- **S5 Skipped trips.** A skipped trip is not in the plan, so the scene lists it at the end, and a tap can restore it.
- **S6 Exact trip.** A change uses the event id, not the position in the plan. A trip that is no longer in the plan gives an error.
- **S7 Undo Drive.** The menu shows "Undo Drive" for a chosen drive. It never did: it compared `DRIVE` with the stored `drive`.

## Tasks

- [x] T1 (S1, S2) Dashboard.js, inline.
- [x] T2 (S3 to S7) Dashboard_Scene.js, Override_Injector.js, Menu_Options.js, tasker/build_project.py, inline.
- [x] T3 Documents, full suite, phone package (done 31/12/2026); phone check (done 01/01/2027). This change needs a new import of the project.

## Log

- L1 (31/12/2026, owner): "I think that now we have this new setup, we can include more information about the next event on the
  notification, it would be very useful if clicking on one of the trips on the tasker scene would allow us to make changes to
  that trip."
- L2 (31/12/2026, owner): "we only need the next set of trips. We don't need to conclude more of the day on the notification, as
  we can just click on that to get the scene. So we only need information for that first trip, which may be multi-step."
- L3 (31/12/2026): the command task aborted a new command while it was still running. If "Show Scene v2" waits until the screen
  closes, a tap in the screen could be lost. The task now runs both.
- L4 (31/12/2026): the review was approved. Two of its comments are fixed: the marker of a cached transit route showed as a
  connection, and long connections could hide a later step. Not fixed: a fast double tap can set and remove the same change.
