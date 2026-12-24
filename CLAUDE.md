# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

`AGENTS.md` (imported above) holds the blocking behaviour rules, the single-writer table, script responsibilities, required log codes and code style. This file covers only what it does not.

## Commands

There is no build, linter, type checker, `package.json` or CI. Tests are plain Node scripts that exit 0 or 1.

```bash
# One test
node harness/test_dispatcher_ac9.js

# Full suite, listing every failure
for t in harness/test_*.js; do node "$t" >/dev/null 2>&1 || echo "FAIL $t"; done
```

`node harness/test_*.js` (as written in `openspec/config.yaml`) runs only the first file; use the loop.

The AI commit review (`gga run`, configured in `.gga`, rules in `AGENTS.md`) is disabled: its `opencode` provider command is not installed. The hook is kept as `.git/hooks/pre-commit.gga-disabled`. Commits therefore get no automatic review.

## Runtime model

The root `*.js` files run as Tasker JavaScriptlet actions on Android, not in Node. Each is standalone: no `require`, no modules, no shared code. They use only Tasker primitives (`local`, `setLocal`, `global`, `setGlobal`, `readFile`, `writeFile`, `deleteFile`, `flash`), and all variables are strings.

- **Shared helpers are copied into each script.** This covers the `TESLA_CONFIG.json`/`DATA_ROOT` preamble, local-day helpers, route-cache validators, ID parsing and constants such as the batch size limit. When you change one copy, find and change the others. `test_day_helper_drift.js` and `test_cache_validation_drift.js` guard only some of them.
- **Top-level names can collide.** The harness can run several scripts in one `vm` context, where re-declaring a top-level `const`/`let` is a SyntaxError. This is why copied constants use `var` and why many names carry a script prefix (`STATE_CMD_`, `rcm`, `gk`, `sb`).
- **Data paths** resolve from `dataRoot` in the gitignored `Tasker/Tesla/TESLA_CONFIG.json`, falling back to `Tasker/Tesla/Data/`.

## Architecture

Scripts communicate only through staged Tasker variables and JSON data files. An action stages a command name in `%par1` and its JSON payload in `%par2`; the next action in the same task consumes them. The order of Tasker actions is therefore part of the program, although it is not in the code.

**Command routing.** `TDS_State_Command.js` validates `%par1`/`%par2` against an exact command table, then hands off to one owner: `Trip_State_Reducer.js`, `Override_Handler.js`, `Generation_Publisher.js`, or the Manual Action Handler. The last is not a separate file; it lives inside `TDS_State_Command.js`. A new command needs both a router entry (with its field contract) and owner support. Several reducer commands from one pass travel in one `REDUCER_BATCH`.

**Planning pass.**

1. `Alpha.js` ingests calendar events. `Cluster_Builder.js` and the API chain work out drop-in order.
2. `Finaliser.js` builds a candidate and `Generation_Publisher.js` commits it. This must precede simulation, because the Sandbox reads the committed master.
3. Per block, `Sandbox_Engine.js` simulates and stages the typed `%block_queue`.
4. Per leg, the API chain supplies a route and `Compiler.js` appends the leg to the itinerary candidate, which is published again.

**API chain.** `Gatekeeper.js` (cache decision) → `API_JSON_Build.js` → Tasker HTTP action → `API_Parser.js` → `Route_Cache_Manager.js`. Requests carry a correlation envelope so that stale responses are discarded.

**Atomic generations.** Each publish writes files named by generation (`gen:<unix10>:<hex4>`, with `:` encoded as `_`), and writes `TDS_Run_Manifest.json` last. Readers find the active generation through the manifest. The publisher also drains the reorder queue and stages `RECONCILE_GENERATION` for the reducer.

**Mid-chain rule.** During publication `%par1` must stay the publish candidate until the publisher consumes it. Finaliser observations and releases therefore use their own locals (`%tds_obs_batch_par1/2`, `%tds_release_par1/2`).

`Dispatcher.js` (vehicle actions) and `Dashboard.js` (display) consume the committed result.

## Harness

`createSandbox({ locals, globals, files, nowMs, failures, serialMode })` in `harness/mock_tasker.js` returns `{ sandbox, store }`; `runScript` in `harness/runner.js` runs a production script in it. Assert on `store` (`locals`, `files`, `flashLog`, `writeLog`, `runError`).

- By default the mock injects synchronous `reducer()`, `handler()` and `publish()` shims, which do not exist on the device. Scripts branch on `typeof reducer === "function"`. Use `serialMode: true` to test the real staged handoff; the default mode can hide lost commands.
- Scripts often catch their own errors and `flash` them, so check `store.flashLog` as well as `store.runError`.
- Set `process.env.TZ` at the top of each test. Day logic uses local time and must hold across DST changes.
- Real Tasker behaviour (variable persistence between actions, `%` expansion) can only be checked on the device.

## Reference documents

- `openspec/specs/itinerary/spec.md`: the behaviour spec. Code comments and tests cite its IDs (`INV-`, `RULE-`, `REQ-`, `SCN-`). Completed changes are in `openspec/changes/archive/`.
- `TASKER_PLANNING_TASK.md`: exact planning-task wiring, action by action. Update it when a script's staged variables change.
- `TASKER_SETUP.md`: device layout, publication pass, variables, data-file bootstrap and the on-device smoke checklist.
- `harness/README.md`: how to add a test. Its test list and coverage table are out of date.
