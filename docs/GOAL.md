# Native session Goal

The compact icon next to Supervisor shows a Goal label above 420px Webview width.
Its center stays filled for an active or paused Goal and returns to hollow on
native completion or clear. Opening the editor alone does not create a Goal.
The icon opens an objective/acceptance editor inside the existing
composer, replacing its visible text area until Start or Cancel. The original draft
and attachments remain untouched; changing sessions closes the editor. Combined input
is passed to native `/goal` (4,000 characters), so criteria survive server storage
and compaction. One active goal belongs to one session; children/forks do not
inherit it. Only services exposing the native goal RPC enable the feature.
No OpenCode version allowlist is used. Existing 1.x and earlier 2.x chat stays usable.

Start/resume are ordinary GUI-owned turns, using the selected agent/model and the
existing event/finalization pipeline. The original draft and attachments are kept. Continue is a control action: its
internal resume prompt is hidden, and its reply extends the previous Goal reply
visually. The original and resumed replies retain separate canonical identities
and execution finality. Bounded identity links survive switch/reload; unrelated
prompts, reverted/unmounted rows and intervening change lists are not merged.
The Goal card retains Append for the current execution. Actual appended requirements
and their delivery state remain visible; only the internal resume command is hidden.
The corresponding user bubble displays a single card in the normal user color:
objective, acceptance criteria and Pause/Continue/Edit/End. The duplicate plain-text
projection is hidden only while its anchored card is mounted; canonical text and
appended messages remain intact. Progress, status and review details appear only
in the owning assistant bubble. Native completion, not assistant text,
marks it complete. Pause/End disable automatic continuation; running work can remain.
Use the normal Stop control to interrupt an execution. Append adds requirements;
Steer changes input delivery. Neither silently rewrites the goal's objective.

State refresh is read-only and does not call a model. Native goal reviews and
continuations do call the selected model. Commands are not retried after uncertain
failures. Switch/reload reads state again, and late responses cannot cross sessions.
Goal anchors are metadata in Webview state; chat snapshots are not rewritten.

Primary contract sources inspected on 2026-11-16:
- https://github.com/anomalyco/opencode/blob/dev/packages/schema/src/goal.ts
- https://github.com/anomalyco/opencode/blob/dev/packages/core/src/plugin/goal.ts
- https://github.com/anomalyco/opencode/blob/dev/packages/protocol/src/groups/rpc.ts
- https://github.com/anomalyco/opencode/blob/dev/packages/protocol/src/groups/session.ts
- https://github.com/anomalyco/opencode/blob/dev/packages/gui-plugins/src/goal/renderer.tsx

Validation evidence is recorded below after the Windows acceptance run. No
production service/configuration or external model is required for these checks.

Compatibility detail: on actual OpenCode 2.2.1, command.list is empty even though
Goal RPC and `/goal pause` work. Probe RPC, not command-list membership. The empty
session string is an allowed String input for a read-only capability check before
the first conversation exists. 404/405 or valid-request 400 disable only Goal;
authentication, service failure and malformed output remain unavailable observations.

## Windows acceptance (2026-11-16)

- Isolated actual OpenCode 2.2.1 binary, npm artifact SHA512 checked. All XDG,
  configuration, cache, state and temporary paths pointed inside `.lab/goal`.
- Native RPC returns null independently for two new sessions. Native Goal performs
  two main steps and two reviews against a deterministic loopback-only model;
  it continues once, then reports complete. Another session remains without a goal.
- Pause during a held model response, resume the same goal, and clear all pass.
- The actual compiled OpenCodeClient uses its normal native transport and real SSE
  to run a Goal to final. A queued Append is admitted and successfully changed to
  Steer before delivery; the final belongs to the same owning session. No V1
  fallback or duplicate prompt submission occurs.
- Actual older OpenCode 2.0.31 reports unsupported Goal cleanly. No production
  configuration, service, model selection or task was changed.
- No external model calls; the local model fixture alone produced the responses.
- Headless Windows Edge rendering checked the message-attached card and placement
  next to Supervisor. Visual evidence is `.lab/goal/preview.png`.
- Unit/contract coverage includes owner/request identity, stale replies, concurrent
  session commands, reload anchor promotion, hidden/unmounted messages, reserved
  inputs, malformed state, ambiguous commands without retries, and multi-round
  synthetic roots with append and resume. Standard gate results follow in the
  completion record.

Completion gates: 249 suites / 2,012 tests pass; `npm run compile`,
`npm run check:webview` and `npm run check:webview:determinism` all exit 0.
The optional Goal argument is covered by the original ordinary-send orchestration
matrices, with the reviewed signature/hash updated for this intentional extension.
The 6.2.0 local VSIX includes the Goal bundle and extension adapters, with source,
local configuration and `.lab` artifacts excluded. No version bump or plugin
publication is part of this change.

Startup correction: the Goal bundle waits for DOMContentLoaded when loaded by the
parser. main.js registers its composer bridge in the earlier DOM-ready callback.
Reading the bridge eagerly skipped mounting permanently. Regression tests now
exercise that real listener order, late scripts and a missing bridge. A Windows
Edge parser-time fixture reproduces the missing icon before the fix and verifies
its presence after rebuilding; unsupported Goal capability still leaves a visible
disabled entry.

Startup correction validation: 250 suites / 2,016 tests pass; compile, Webview
checks and deterministic builds pass. Edge reports the parser-time Goal icon
absent before the correction and mounted after it. GUI version remains 6.2.0.

## Goal tracking after a parent final

A final chat reply is a completed parent execution, not a completed objective.
Native background subagents can still be running, even if their session retains
an older succeeded outcome. A read-only Goal runtime projection queries the current
active set, verifies workspace and ancestry, and reads bounded recent tool names
and activity timestamps. It rechecks active membership and the Goal revision before
publishing. Failed observations are explicitly unavailable; no worker is declared
complete from an old outcome, a completed tool or an idle parent.

Live progress appears only in a compact footer attached inside the latest
post-kickoff assistant bubble when the chat turn is finished. It shows running child identities/tools, observation and activity ages,
waiting/paused/unknown state, and explicit native Goal completion. It neither
reopens finalized messages nor changes their snapshots. Completed children drop
from fresh observations. Monitoring does not call a model, send a reminder, poll
the model, approve permissions, or redispatch work. Pause still does not stop
existing child executions; paused Goal observations can keep showing them.

Local .goal-test artifacts are excluded from VSIX packaging.

Progress correction validation: 251 suites / 2,026 tests pass; compile, Webview
budgets and deterministic builds pass. Windows Edge renders a live child/task
footer inside a finalized assistant bubble. A read-only check of the reported
production Goal found native status complete; no production mutation or model
request was sent. Settled footers keep their observed message identity or a native
creation-time boundary, so subsequent unrelated replies do not inherit an old
Goal completion label. The local test package remains 6.2.0.


Layout consolidation validation (2026-11-17): 251 suites / 2,029 tests pass;
compile, Webview budgets and deterministic builds pass. Windows Edge verifies the
single user-colored card, assistant-only progress, visible appended requirements,
inline editing and ordinary draft/attachment restoration. Editor tests also reject
submission after session selection or replacement of the original Goal. Version
remains 6.2.0; this changes presentation only, not the native Goal scheduler.


Resume presentation validation (2026-11-17): a full regression run passed 253 suites /
2,038 tests. Final control/Append refinements passed 94 focused tests spanning Goal,
normal turn identity, native client integration, Append aliases and snapshot handling.
Windows Edge verifies one resume submission, hidden internal control text, joined
assistant display, canonical identity persistence, progress placement, draft retention
and visible queued appended requirements. No production Goal or model was invoked.


Goal progress reuses the normal inline subagent cards for current background children:
role/model, recent text with Show more/less, and parallel tool input/status rows.
The text is a bounded recent observation, not a rewritten child transcript; oversized
previews are explicitly marked. Expansion survives observation refreshes. Completed
children disappear from fresh active observations. No model is called by monitoring.


Shared-card validation (2026-11-17): 253 suites / 2,044 tests pass; compilation,
Webview budgets and deterministic builds pass. Windows Edge uses the actual shared
renderer and Goal bridge to verify role/model, recent text, parallel command/file
rows, Show more/less across refresh, stable button focus during age ticks and an
unchanged finalized parent. Child detail reads retain scope/ancestry checks and
exclude reasoning and unrelated environment input values. GUI version remains 6.2.0.


Streaming seam correction (2026-11-17): the join fill used the same ::before layer
as the animated streaming-border mask, leaving the gap hollow while the resumed
reply was running. The fill now uses ::after; the ring keeps its own mask and
animation, with its internal top edge clipped. Windows Edge reproduces the dark
strip before the fix and verifies a solid join afterward. The 27 relevant resume/
Goal tests, Webview checks and deterministic build pass. Version remains 6.2.0.
