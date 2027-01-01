# Dashboard as a Tasker scene

Objective: show the plan on a full screen that the owner opens from the notification.
Branch `feat/dashboard-scene` from `feat/parking-place` (`19f61ce`), because both change `Dashboard.js` and the phone folder
holds one version. Merge it after the parking place. Status: **done: built 31/12/2026, phone check passed 01/01/2027**.

Threat model: a scene that fails to open must not remove the notification, the buttons or the menu. Hostile text in a calendar
title must not break the scene JSON. Other attacks are out of scope.

## Facts

- The display is now an AutoNotification notification (`TeslaEngine`) from `Proc_Render_Dashboard`. It has at most nine text
  lines and three buttons. A tap sends `TDS_Menu`, and `UI_Action_Router` shows a list dialog with `%menu_options`.
- The project has no scene. The export is from Tasker 6.8.2-beta. Scenes V2 came with Tasker 6.7: a JSON layout that the
  action "Show Scene v2" shows by name or as inline JSON. A script can write this JSON, and tests can check it.
- The action code 479 and its argument order come from a third-party project, not from the Tasker documentation.
  T1 checks it on the phone.
- The Scenes V2 wiki gives the tap action: `{ "type": "TaskerCommand", "command": "..." }`. It fires the Tasker Command event,
  which the profile `TDS_Command_Handler` already uses for `TDS_*`.
- No source confirms that a notification opens a scene directly. The tap must go through the present `TDS_Menu` command.

## Scope (option A, approved)

- **S1** The notification stays as it is, with its countdown, buttons and lock screen text.
- **S2** A tap on the notification opens the scene in place of the list dialog.
- **S3** The scene shows the status and next sync, the battery now and needed, and one card for each trip. There is no
  nine-line limit. Late trips and charge warnings have a different colour.
- **S4** The scene shows the present buttons and the useful menu options. Each one sends its present command.
- **S5** If the scene cannot be built, the list dialog opens as now, and the log records the reason without places or titles.
- **S6** The scene is read-only. It reads one committed generation and writes no data file.

## Tasks

- [x] T1 A small test scene with one text and one button. The owner checks on the phone that it opens and that the button works.
  The file `TDS_Scene_Test.tsk.xml` is in the phone folder (31/12/2026). It is a separate task: no project import.
- [x] T2 (S3, S6) Build the scene JSON, tests first.
- [x] T3 (S2, S4, S5) Connect the notification tap, the commands and the fallback in `tasker/build_project.py`.
- [x] T4 Documents, full suite, phone package (done 31/12/2026); phone check (done 01/01/2027). This change needs a new import of the project.

## Log

- L1 (26/12/2026, owner idea): "Change the display in the Tasker setup to use a scene."
- L2 (31/12/2026, owner): the next change can start during the phone check of the parking place.
- L3 (31/12/2026, owner): option A, and permission to put the test scene in the phone import folder.
- L4 (31/12/2026, owner's phone check of T1): the scene opens and the buttons work, but the Button component shows no text.
  The documentation gives the key that the test used, so the cause is not known. The buttons are now a Box with a Text.
- L5 (31/12/2026): the scene shows all useful actions from `Menu_Options.js` in one group, not the notification buttons and
  the menu separately, because the two lists have the same actions.
