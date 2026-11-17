# Native session Goal

The icon next to Supervisor opens an objective/acceptance editor. Combined input
is passed to native `/goal` (4,000 characters), so criteria survive server storage
and compaction. One active goal belongs to one session; children/forks do not
inherit it. Only services exposing the native goal RPC enable the feature.
No OpenCode version allowlist is used. Existing 1.x and earlier 2.x chat stays usable.

Start/resume are ordinary GUI-owned turns, using the selected agent/model and the
existing event/finalization pipeline. The original draft and attachments are kept.
The corresponding user bubble contains a compact card: objective, native status,
review reason/rounds, Pause/Continue/Edit/End. Native completion, not assistant text,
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
