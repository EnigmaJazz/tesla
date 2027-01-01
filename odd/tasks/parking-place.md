# Separate parking place

Objective: plan a drive to a parking place that is not the event or the stay, and the walk between them.
Branch `feat/parking-place` from `master` (`7e6d6e9`). Delivery: work-unit commits, one merge after the phone check.
Tests: `node harness/test_parking_place.js` (new); the full harness loop once at the end. Status: **done: built 30/12/2026, phone check passed 01/01/2027**.

Threat model: a wrong or unknown tag must not lose a trip or send the car to a wrong place. Hostile calendar text is out of scope.

## Specs

- **S1 Tag.** `#park:<place>` in the description of an event or a stay, for example `#park:DY7 6HL`. The place is a postcode,
  an address or a name. It ends at the end of the line, at the next `#`, or at an HTML tag. Alpha looks it up in the geocode
  cache and adds an unknown place to `%locs_to_fetch`, the same as an event location.
- **S2 Unknown place.** If the place has no coordinates, the planner logs `PARKING_PLACE_UNRESOLVED` (no place text) and plans
  as it does now, to the event.
- **S3 Drive in.** A planned `DRIVE` to an event with a parking place becomes two legs: a drive to the parking place, then a leg
  from there to the event. The second leg uses the present rule for the way to a distant car: a walk below 1500 m, else
  transit or lift. The car state is then the parking place. A leg that is not a drive ignores the tag.
- **S4 Time.** The drive leaves in time for both legs and the arrival buffer. The lateness calculation and the simulation of
  the alternatives (`simulateChainArrival`, `simulateScenario`) include both legs.
- **S5 Stay.** Each drive to the stay uses its parking place: the first arrival, a return at the end of a day, a pitstop and
  a manual route to base.
- **S6 Car at its parking place.** A car at the parking place of the active base counts as a car at the base. It causes no
  return drive, no `DRIVE` for a short walk back, and no "car away" return.
- **S7 Already parked.** If the car is at the parking place of the event, a sync plans only the leg to the event, also with a
  chosen or learned drive. It does not plan the drive again.
- **S8 Way back.** The walk to the car before the next drive uses the present `RECOVERY` leg. No new code is expected; a test
  pins it.
- **S9 Car navigation.** The drive leg sends the parking place to the car. The walk leg sends nothing to the car. The drive to
  a parking place is a planner leg: Drive Instead, Add Pitstop and stop logging do not act on it as an event.
- **S10 Dashboard.** The drive shows as a drive to parking, and the walk shows with the event title. A stay with `#charge` and
  `#park` has its charger at the parking place (owner, 31/12/2026).
- **S11 No tag.** Without `#park:`, all output stays the same, with two exceptions (owner, 31/12/2026). A first walk to the car
  that is planned more than 10 minutes ahead keeps its planned time, and is not "leave at once". A walk to the car shows no
  "Late" or "Buf" warning, because it has no arrival time of its own.

## Tasks

- [x] T1 (S1, S2, S11) Alpha: read the tag, resolve it, add `parkCoords` to events and an optional last field to the base record.
- [x] T2 (S3, S4, S7, S8, S11) Sandbox: the two legs for an event, and the time calculation.
- [x] T3 (S5, S6) Sandbox: the stay, the end of the day, pitstops, and the car-at-base checks.
- [x] T4 (S5, S6, S9, S10) Return_to_Base, Dispatcher, Dashboard, Menu_Options, Compiler.
- [x] T5 Documents, full suite, phone package (done 30/12/2026); phone check (done 01/01/2027).

All tasks: inline, tests first, one commit each.

## Known risks

- `Sandbox_Engine.js` has five places that force a drive when the car is more than 300 m from the base. A missed place plans
  a false drive at each sync. T3 has a test for each.
- The parking leg needs its own planner id prefix. Every check of `REC_`, `PIT_` and `EOD_` must also accept it (Dispatcher,
  Menu_Options).
- The geocode of a postcode is the centre of the postcode, so the car can navigate to a point near the entrance.
- The time from one leg passes to the next in the Compiler. A test must prove that the walk starts when the drive ends.

## Log

- L1 (30/12/2026, owner idea): "add an option for parking the car somewhere different to the place that I'm staying."
- L2 (30/12/2026, owner): "Yes to all": any event and not only stays; a tag in the calendar event; the same parking place for
  each return during a stay.
- L3 (31/12/2026, owner): "Yes I do" to the two differences for plans without the tag that the review found. S11 and its tests
  now include them.
