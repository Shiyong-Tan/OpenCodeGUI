# OpenCode GUI modularization architecture

Live virtual-owner handoffs retain previous geometry as provisional estimates across presentation revisions and explicit invalidation. Fresh measurements remain revision-scoped; stale persisted measurements are still rejected. Structural anchor compensation briefly owns measurement scrolling, so ResizeObserver cannot apply the same height delta twice. Fine DOM anchoring handles real changes within that bounded ownership interval.

Task bookmarks share the Side question split layout variable `--sq-width`: while split view is active, their right edge follows the main chat boundary. This is a CSS projection only; opening or resizing the panel does not change task ownership or visibility state.

Bookmark captions are local presentation metadata owned by TaskTags, keyed by
session and canonical prompt root. Every prompt prefers a subject from
child titles in that prompt's accepted background round, restricted to its child
IDs. Prompt-derived captions stay provisional until a meaningful child title arrives.
Captions retain distinguishing actions, then freeze across updates and reload;
the original prompt remains the expanding hover marquee without a duplicate popup. Legacy captions migrate once. Caption
text never supplies ownership evidence and makes no model requests.

Chat viewport follow intent remains owned by `autoScrollPinnedToBottom`. Sending a new prompt or explicitly jumping to the bottom enables following. Upward wheel input cancels queued alignment immediately; passive layout events cannot re-enable following after that input expires. Direct navigation back to the bottom can resume it. Tool status patches use ordinary follow-aware scrolling.

The implemented async ownership, publication and recovery boundaries are documented in
[Asynchronous prompt architecture](asynchronous-prompt-architecture.md). Delivery and
file settlement now use independent mailboxes; native reads and file-card mutations
serialize under their own session owners. Both native caches share stable-prefix
proof, and snapshot/Webview acceptance shares immutable prompt identity and native
reply ordering. Failed repository lock admission releases its waiting mailbox.

V2 Changed files cards are collected and published once per actual terminal reply.
A durable version-3 collection receipt prevents timer/reload rescans, including on
failure or unavailable Git checkpoints. V1 retains its existing emitter. See the
asynchronous prompt architecture for report/tool provenance and Git ignore filtering.
The union of scoped main and child file reports owns the displayed paths; native rollback
proof does not control their visibility or color. Unsafe file exclusions remain
internal and are explained by Undo confirmation.

Native notification ownership and execution ownership are distinct. A verified child
report keeps its original dispatch root, but when inserted between a confirmed
`tool-calls` frame and its continuation it cannot replace that frame's admitted
input. V2InputOwnership and BackgroundRoundReader share NativeFrameBoundary
evidence. Idle or a later verified input closes each completed formal-reply frame
independently; pending children still gate task completion. Unknown notifications
remain unowned. Ownership revision 2 can replace a pre-fix projection, while stale
older revisions cannot restore it or reopen a corrected result.

BackgroundRootRepair handles only the specific old corruption where a saved round
claims a reply now proven to belong to another native user. With no foreground
writer, the bounded native recheck supplies the exact missing user/anchor and
corrected rounds. SnapshotStore atomically inserts them in proven native positions,
changes only the mistaken backing metadata, and preserves original bodies/order,
segments and hidden fences. The Webview applies that same persisted repair to its
own session store without changing composer ownership. Accepted repair receipts
survive stale exports; malformed hints and hidden/reverted users cannot recover.
This path never imports arbitrary remote history or calls a model. All formal
answers remain in their proven prompt receipt; there is no content-based classifier.


Native formal-answer presentation uses completed `content[].native.phase=final_answer`
parts, grouped in native order only after BackgroundRoundReader proves their original
prompt ownership. `BackgroundRound.finalAnswers` persists this display receipt while
`text` and every backing message retain the latest raw canonical body. The same
receipt supports synchronous multi-answer prompts without inventing child tasks.
The projector shows the latest formal answer and exposes earlier formal message IDs
as a collapsed previous-answer list, in native order. Pending current text still replaces
the main body, and completed commentary cannot replace the last formal answer.
The renderer owns only session/anchor-scoped fold expansion; it lazily renders rich
previous answers without changing canonical bodies, timeline, Undo or changelists.
The row reveals a line above the bubble only on hover, keyboard focus or expansion;
its padding animates while retaining the original hover hit area to avoid oscillation.
Collapsed, unfocused rows reserve no extra space. Quotes
from an expanded answer retain that answer's canonical ID and context.
Streaming updates replace by identity, and completed commentary is excluded. Unknown-phase providers retain the
legacy fallback. Temporary-history preferences cannot overwrite a proven formal
projection. Visible saved background rounds also seed native rechecks when an older anchor
lacks parentID; these are read hints, never ownership proof. Reload and stale
exports preserve the receipt; hidden/reverted roots
still reject it. Copy and quote use the same displayed text. No file rollback or
Git ownership changes are introduced.


Before `chatDone`, both normal and recovered finalization obtain a bounded native
background handoff receipt for the captured user/assistant identity. The main turn
still seals, but its first Webview render already projects pending child work.
Unknown observation projects checking rather than a visually completed reply; the
one-second read budget never waits for child completion or invokes a model. The
existing monitor remains the sole persisted follow-up publisher: a terminal reply
awaiting snapshot publication cannot clear the pending presentation via an early
status message. Only the owning published round or a proven foreground-only final
clears the handoff. This does not reopen the sealed main generation or alter
composer, Undo/Restore, changelist ownership or canonical message bodies.


Native execution confirmation and ID upgrade use `V2ExecutionWindow`: read newest-first
until the explicit current user/assistant IDs and their input ancestry are proved.
Only follow-ups within that task require older dispatch evidence; unrelated earlier
follow-ups cannot force a whole-session scan. This path stays bounded even when the
full transcript exceeds the read-cache budget. Native ID upgrades never export a
fixed count of unrelated visible replies. V1 keeps its accepted export path. Binding
and turn guards reject superseded upgrades, and final selection uses info timestamps.
Finalization logs separate commit, ID upgrade, snapshot and background-check durations.

`V2TranscriptCache` owns only a connection-local read optimization. Full native reads
retain a prefix through a validated idle boundary, stopping before any unfinished
assistant/tool record. Each refresh reads newest-first back to that boundary and
replaces the entire mutable tail. Changed or missing boundaries discard the old
prefix; revert, compaction and deletion events invalidate it, including in-flight
reads. Same-session refreshes serialize while sessions remain independent. The cache
holds at most four sessions / 32 MiB of native JSON and never writes snapshots,
message ownership, Undo or lifecycle state. Fresh active status still governs finality;
new service bindings start cold. Recent ancestry reads retain their existing proof gates.

Background final insertion verifies native order only from its original visible user
root onward. Earlier snapshot display order is an immutable prefix, not a reason to
reject a later task's proven reply. The current-task suffix, unknown native records,
hidden/reverted roots and backing-message conflicts retain their existing guards.

Native foreground recovery uses execution reconciliation rather than the V1 finish
scan. `V2InputOwnership` proves subagent notification ancestry from confirmed native
dispatches; history and live notification routing share that proof. Unknown and
overlapping cross-prompt dispatches retain an unowned notification boundary. Recent history
reads past notification boundaries until dispatch ancestry is available. Only the
native execution outcome establishes a final; step completion never does.

Notification ancestry tracks pending dispatches, not permanent child-session bans.
A terminal native child report closes its previous dispatch; a later confirmed
dispatch can establish a new prompt owner. A saved final whose ownership is unproven
is deferred, never described as an execution without an answer and never used to
abort a different foreground turn.

Native file lists and checkpoints use the GUI union of same-task main and child
file reports, normalized and Git-ignore filtered. Child reads collect declarations
only; no mutation-tool or independent per-file ownership proof gates a checkpoint. New reported checkpoints use chronological Undo and
saved-state Restore; legacy map fences are read only for legacy entries. See the
asynchronous prompt architecture for admission and collection boundaries.

Native background append ownership joins user inputs only through explicit persisted
append receipts or the exact native admission identity. The reader verifies both
native user records and their order before collapsing them to the original prompt.
The snapshot and Webview resolve an assistant anchor's append parent through the
same unique receipt even when the appended user record remains in the timeline.
A later subagent report can parent the final answer. The ordered native anchor
still confirms receipt of the matching append on publication and reload.
Finalization persists the current original prompt as well as its appended native user inputs, retaining explicit receipts for reload. A missing observation is unknown; foreground completion requires a proven stopped
reply with no child dependency. Pending observations retain their monitor checkpoint.
Append remains available on a visible pending background root even after the main
agent returns. Its admission rechecks native task state and queues a root-bound user
input without opening, replacing, or clearing any foreground turn. Terminal rounds
remove that append affordance; cancellation and hidden-root fences still apply.
Accepted background append receipts persist atomically on that root. Queued but not
yet delivered receipts remain completion dependencies. Persistence failure after
admission is uncertain, never a failed submission that encourages duplicate sends.

Prompt task tags start only from verified pending background rounds after an early parent final; ordinary foreground turns never create tags. A persisted qualification flag filters old foreground tags while preserving unread completion and dismissal for qualifying tasks. Tags are a Webview-only projection keyed by session and original user
message. They retain unread completion acknowledgements in merged Webview state,
not canonical history, and reveal through the existing virtual-message navigator.
Native foreground finalization and batched background discovery supply verified
pending/final observations; a main-agent early final does not finish a tag while
its background round remains pending. Historical completed rounds do not create
new unread tags. Clicking an active tag only navigates; clicking a terminal tag
also acknowledges it. The hover/focus close button dismisses either active or terminal tags without navigating or cancelling execution; dismissal persists through identity migration and reload. Three equal-width bookmark tags form a right-hand vertical
dock directly below the session header, independent of the composer and Supervisor
button position. Tags are 80px wide (bounded to 22.5vw), with a pointed left edge and square right corners; hover/focus
uses the opaque status color with white text and expands left to twice the resting width. The resting fill is 25% opaque with a subdued outline matching its status color; resting text is translucent and becomes opaque on hover/focus. The left tip stays 14px wide at either tag width, and a separate rectangular viewport clips scrolling text clear of the tip and close button. Long titles start scrolling immediately on hover/focus. Labels normalize contractions and rank bounded, same-clause topic phrases using specificity, acronym context and request position. Quotes are fallback context only; Markdown destinations and fenced code are excluded. The tag stores its bounded label source so multiline prompts keep the same label after reload; unchanged sources are not rescored on every refresh. This projection never changes task ownership or calls a model. No model calls or scheduler
are introduced, and background result notifications no longer open VS Code toasts.

Native legacy-style subagent status cards require an explicitly observed native
step/call and returned child identity. Unknown late tool events cannot borrow the
latest input after reload. Status payloads carry original prompt/call ownership;
the Webview excludes another prompt before attaching to its Thinking bubble.
Original background cards use BackgroundRoundReader. Current invocation titles
replace persistent child-session titles, without renaming native sessions.

Foreground resync requires explicit native user ancestry. A mismatching parent
cannot pass a timestamp fallback; native records without proven ancestry remain
outside the foreground replay. Notification routing retains immutable message
ownership, reevaluates visibility against the current foreground root, and can
replace an unknown cached route only with canonical reader proof. Unproven
subagent notifications cannot borrow the latest user. The Webview rejects known
foreign background metadata/chunks/finals before changing temporary bindings,
text, timing or busy state. Buffer flushes carry their canonical assistant ID.
Background projections remain the only delivery path for those task replies.
Native content/tool/file events capture their foreground user identity at emission,
before listener queues. The Sidebar rejects a queued event when that explicit
identity differs from the active root, and the Webview rechecks it against the
canonical user binding even before background discovery completes. Re-emission
preserves the original identity. No observer can relabel queued A events as B.

Native background file settlement uses the proven original prompt/invocation
ownership from `BackgroundRoundReader`. `NativePromptChanges` queries inclusive
native user-message diff ranges (never assistant, idle or synthetic IDs) and reads child ranges only for their
verified original owner. Forwarding evidence from a delivered task to another
running task does not acquire that task's completion dependency. Explicit user
follow-ups to unfinished work retain their existing dependency semantics.

Background delivery distinguishes a retired/hidden owner from a transient snapshot
refusal. A previously observed scope remains monitored across a missing read or
publication retry, including after reload; deferred reasons are logged once per
scope/reason. Only a successful publication may notify completion. Verified final
records can append after internal changed-file cards while native ordering and
unknown/hidden suffix fences remain intact. This does not revive a sealed turn.
Each monitor tick publishes all available replies before attempting file/Git
settlement. Publication and settlement failures are isolated and coalesced per
scope, so an obsolete task's file error cannot starve another prompt's final.
Windows child directories compare normalized separators, casing and trailing
slashes. Startup logs identify the `prompt-task-tags-v6` build.
Legacy blocking `supervisor_dispatch` returns with structured
`event=completed / phase=terminal` are already delivered work, not pending native
invocations. History recovery closes their stale background projection against
the original sealed reply and idle record; it does not await a native child
notification that this legacy route never emits. This is not process-stop proof.

Discovering an older root outside a warm transcript cache triggers a bounded fresh
prefix proof, rather than repeatedly rejecting the same narrow cache. Foreground
finalization checkpoints retain their explicit user/reply anchor hint across
reload (including old foreground checkpoints marked pending). History discoveries
cannot create that hint; accepted native observations or an explicit persisted
parent binding can establish it. Snapshot visibility is rechecked before use.
The native reader additionally proves a single user frame without an intervening
user/idle and with the anchor immediately preceding its terminal idle. This lets
another task's native completion steer into that frame without stealing the
canonical user reply. Tool invocations retain their original notification owner;
unsigned Supervisor alerts cannot authorize a new anchor. No text/position/clock
heuristic invents prompt identity, and the foreground turn is never reopened.

When native admission omits idle between a completed result and the next user
input, the background reader can seal the preceding owned reply using its
explicit `final_answer`, `finish: stop` and validated completion timestamp.
This proof requires all owned child notifications already received and the reply
to remain the frame's last assistant, without tools. It does not synthesize an
idle record or close the session. Active descendants, waiting-reply fences and
prompt ownership still gate completion; later prompts never lend their idle.

A terminal child report with missing dispatch ancestry can follow an independent
foreground answer. The projection seals only a completed formal stop with a
matching reply marker and direct registered input in the same session. The
intervening frame may contain settled tool steps with no delegation. The report
stays unresolved and supplies no ownership evidence for subsequent messages.

Native subagent invocation ownership requires the returned child metadata, not
the requested `sessionID`. Validation may reject reuse before dispatch; that
request cannot create a background completion dependency. An error that does
retain confirmed child metadata remains tracked until independently settled.

`BackgroundRoundMonitor` publishes/announces final replies immediately, retaining
a separate settlement checkpoint until workspace writers are idle. Foreground
finalization defers Git capture when background work exists; native child writes
never enter the current parent turn's pending queue. The existing Git map is the
canonical owner of pending/ambiguous Undo fences and explicit prompt commits.
Settlement is serialized with baseline admission, rechecks backend identity and
workspace activity, and never writes the current turn state. Ordinary turns with
no deferred marker are not retrospectively re-committed. Changelists retain the
original assistant anchor across reload. Files claimed by concurrent prompts
remain visible, but shared-file diffs and independent Undo are unavailable;
Force Undo cannot bypass provenance uncertainty. Child reuse across different
prompt owners without native per-attempt ranges remains fail-closed.

Background monitoring schedules each assistant anchor independently. The
32-operation limit applies to concurrent work. All tracked anchors survive
reload, with four slots reserved for live handoffs and older observations
rotated by last poll. A delivered Append can be confirmed from its native
user record when both the captured mapping and private task identity agree,
even after a child notification takes over as the reply parent. Transcript
reads serialize by session and prompt root, share simultaneous page requests,
and refresh from a proven stable prefix for that root. History reads follow
advancing cursors to the required evidence regardless of transcript length.
Repeated cursors, duplicate identities and ancestry cycles invalidate a read.
Reload and delivery retain every verified task, including earlier prompts
outside the current display window. Concurrency controls schedule work without
discarding a prompt, child, report or final reply.
On reload, a matching terminal snapshot and collected change record can retire
a stale checkpoint without re-collecting files. During foreground handoff the
visible prompt retains its Append action. The host rechecks native ownership,
pending state and the service binding before it queues the original task ID.

Prompt commits can finish out of timeline order. Their Undo selects commits by
explicit prompt identity and commit order, then records an aggregate internal
workspace checkpoint after selective file application. Restore checkpoints do
the same, preserving another prompt's independent file state and the user's Git
index. No existing user workspace or historical Git mapping is rewritten during
development or inferred from a screenshot.

Native Supervisor exception routing is a read-only extension of the existing
background and Goal reply readers. `NativeReceiptCatalog` verifies bounded,
HMAC-signed plugin receipts using the retained integration key, independently of
live panel connectivity. Synthetic metadata or message text alone grants no
ownership. The receipt binds original root, assistant/tool call, child, task,
attempt and inbox identity. `BackgroundEventRouter` excludes an older task's
inspection from a later foreground turn; the existing readers update its original
bubble. Reader epochs reject authentication completing after a binding reset.
Canonical history, snapshots, hidden roots, undo/changelists and foreground
finality retain their existing owners. No additional scheduler or history writer
is introduced. Native Goal exceptions use the verified Goal root, including after
resume, and normal Goal continuation/completion remains native.

Goal execution and completion belong exclusively to OpenCode's native goal plugin.
`src/goal/V2GoalAdapter.ts` probes the Goal RPC capability, reads its
location-scoped RPC and issues explicit commands without retries or version gates.
`GoalCommandController` serializes pause/clear per session. Start/resume reuse the
existing composer, TurnCommandController, client turn owner and finalization path;
they do not create another scheduler. Goal synthetic kickoff/resume records can
anchor those turns. Hidden in-execution Goal continuations retain the visible
root (including delivered append ownership) in live and history projections.
Unknown synthetic controls keep their previous behavior.

`webview-src/goal` owns only a five-second, single-flight read projection and its
message-attached card. Selection/request IDs reject late results. Native state
is reread after switching/reload/reconnect; only bounded Goal/message identities
and presentation clock accounting are saved in Webview state, never actionable permissions.
Known hidden or virtualized anchors cannot attach to another bubble. Controls
fail closed on unavailable observations, and a timed-out command is not retried.
Pause/clear stop automatic continuation; neither claims that tools or external
processes stopped. The normal Stop, Append, Steer and interaction owners remain
in force. The inline Goal editor lives inside the composer, temporarily replacing
its visible fields without changing the underlying draft or attachments. Selection
closes it; submission rejects stale session ownership even before the next poll.
The user Goal card inherits the user bubble color and replaces only the duplicate
plain-text projection while mounted. Canonical message text, append blocks and
snapshots are unchanged.

`GoalUserCardProjection` prepares a scoped copy of the current user Goal card in
each detached rich-message root before capture/admission/measurement. Preparation
never moves nodes out of the accepted live tree, so aborted render transactions
leave it intact. After publication the Goal panel adopts that prepared card instead
of replacing the measured collapsed user preview in a later MutationObserver.
Copies retain canonical session/root/Goal ownership and base control handlers
without retaining superseded DOM trees. Ordinary/foreign messages, append blocks,
viewport anchoring, bounded shell fallbacks and canonical history keep their owners.

Goal Continue still creates a separately owned native execution through the normal
turn pipeline. `goal/resume-presentation.ts` stores bounded, explicit control and
assistant identity links in Webview state. A Goal reply projection selects the latest
assistant among proven Goal-root/resume/Append descendants. The existing render
candidate owner suppresses earlier Goal replies and GUI-created resume controls;
the original Goal root is never a hidden resume control or retired progress member.
Render callers supply the canonical role so assistant retirement cannot conceal a
user record, including after persisted membership or alias handoff.
Goal submissions require a fresh accepted composer receipt; blocked sends cannot
reuse a previous Goal anchor, and Append mode cannot consume a Goal command.
New temporary content replaces old progress, and the final reply replaces temporary
content. Canonical IDs, text, finality, undo ranges and changelist ownership remain
unchanged. Missing successors never hide the existing reply, and reverted successors
never resurrect prior progress. Ordinary user messages
(including a manually typed /goal resume) never acquire an implicit link. Aliases
advance only through session-owned mappings or the exact current control owner.
The Goal card offers the existing Append composer for the current execution root.
A resume control with actual appended requirements remains visible with only its
internal command text suppressed; queued/Steer behavior stays with the Append owner.

`goal/clock.ts` accounts for the entire Goal, including background waiting and
excluding confirmed paused intervals. Continue never resets it; native completion
freezes it. Its GUI-start timestamp and observed transitions survive reload and
selection in bounded presentation state. Older Goals without a recorded start show
time unavailable rather than inventing elapsed time from the latest reply. Pauses
that occur and end while the GUI is entirely closed cannot be reconstructed from
the native current-state-only API. The timer never reopens a finalized chat turn.


Goal progress is independent of the chat turn's terminal lifecycle. A native parent
may finish a round while its Goal remains active. The Goal panel supplies a scoped,
read-only send-block predicate to the ordinary composer gate. Active Goals and
pending controls/final replies disable ordinary submission, including keyboard
submission without disabling draft editing. A scoped composer End goal capability
delegates button clicks to the existing Goal card's clear command and native identity
fence. Active Goals show the normal stop SVG; pending/unknown controls stay disabled.
Explicit Append mode takes precedence over this stop capability: button/keyboard
submission uses the existing append eligibility and routing, and never clears the
Goal. Ordinary composer keyboard sends cannot invoke End goal. Edit goal opens a
draft during execution; replacement remains fenced by the existing idle-turn
admission check and becomes enabled when that check clears. Confirmed
pause/completion releases the predicate; a saved Goal waits for its initial native
status read after reload. Continue control identities retain bounded local/native
aliases independently of assistant availability. Their visibility survives reload
without transient identity maps; explicit appended user requirements stay visible.
No message is hidden by matching `/goal resume` text.

`GoalHistoryReader` verifies up to 32 visible native user IDs per observation using
immutable synthetic-record source/Goal metadata, including after the current Goal
is cleared. A per-binding cache bounds repeat reads. The snapshot owner retains
these proofs in `sessionData.meta.goalHistory` without rewriting sealed messages,
timeline or undo data, and preserves them against stale snapshot writes. Hydration
restores control visibility and original native Goal anchors even when all VS Code
Webview state is missing. Ordinary user messages with identical text stay visible.

A native parent may finish its reply while a background child continues.
`GoalRuntime` reads only
active sessions with proven workspace/ancestry, projects bounded recent tool names
and activity timestamps, and fences results against the same native Goal identity
and revision. Previous `outcome` values do not hide a currently active session.
A second active read removes finished children. Activity reads never call a model,
register a child, or reopen a finalized chat turn.
Inside the owning post-kickoff assistant bubble, background observations render
ordinary inline subagent cards and a normal `message-status` line for the parent:
active tools, thinking, background waiting, pause or unavailable observation.
There is no separate Goal region or observation timestamp, and the parent is never
rendered as a subagent card. A compact badge at the top left of the owning assistant
bubble shows native Goal running, paused or completed state (unavailable on read
failure), including during foreground execution. Foreground chat owns its existing
status; the observation view mounts only after that turn finishes, preventing
duplicate status lines or a second canonical writer. Completion clears this live
activity presentation. No-active-workers never implies Goal complete; native state does.
Completed user Goal cards retain their objective and criteria without action buttons
or pause/end hints. The toolbar Goal entry opens a fresh Goal editor after completion.
The Goal bundle budget is 36 KiB / 12 KiB gzip for full native reply ingestion,
progress, reply projection, timing and child details;
other bundle budgets remain unchanged.

`src/goal/GoalReply.ts` separately reads complete native assistant text, not the
bounded 12 KiB activity preview. A validated Goal synthetic root and ordered native
suffix establish session/Goal ownership. The cached cursor stops incremental reads
at a known record; ordinary user or foreign control boundaries stop Goal ownership.
Only an authoritative idle plus fresh execution status seals a native reply.
Rejected post-final SSE events notify a throttled scoped refresh instead of reopening
the old turn. A version acknowledgement avoids resending unchanged bodies.

`webview-src/goal/reply.ts` imports these records through the existing canonical
message store only when the foreground turn owner is inactive. It can adopt a proven
unsealed hydrated record, update its own pending records, or append a new proven
native ID; it cannot rewrite an ordinary sealed final. Older pending Goal records
lose their temporary display flag when replaced but remain excluded from final
snapshots. The original Goal root and explicit native ownership drive the one-reply
projection. Goal completion with an unsealed final shows `Goal finishing` until
the actual complete reply arrives. Initial reload immediately requests that reply.

The Sidebar snapshot owner persists only sealed Goal replies through
`GoalReplySnapshot.ts`: a visible user root and an ordered native boundary must prove
a new suffix, or the UI must already declare the exact missing backing record.
Immutable existing records and undo backing stay intact. `SnapshotStore` serializes
per-session read/modify/write and normal writes; its preserve hook retains committed
Goal finals against stale normal payloads, including stale text under the same ID.
Failures leave the old snapshot readable and permit a later retry. This is an
explicit native-Goal suffix recovery path, not arbitrary remote history merging.

Goal child observations include bounded recent plain text, actual model identity
and per-call tool identities/input summaries after ancestry/workspace checks.
Reasoning and unrelated tool inputs are not projected. `rendering/subagent-cards.ts`
is the single inline card renderer shared by normal messages and the Goal view.
Goal calls this presentation capability with a separate Goal/child expansion key;
it never sets a finalized canonical parent back to thinking. Age-only updates retain
card DOM and expansion state. Fresh active-set reads remove finished children.



Normal Supervisor polling revalidates the authenticated launch and signed discovery
lease on every read, including after each snapshot. Network health/challenge proofs
are reused for at most ten seconds only for the same service, instance, endpoint
and protocol versions. Expiry, signature failure or identity replacement fails
closed; failed snapshot reads force reauthentication. Busy/backoff results remain
unavailable observations without declaring a healthy bridge disconnected. Only
changed, redacted per-session failure/recovery classifications enter diagnostics.

Permission cards expose once, always and reject through the same explicit-click
review-token guard. Every action retains the original request/session identity and
shares stale, pending and in-flight disabling; no default or automatic reply is added.

Native text tracks received delta offsets separately from projected part lengths.
Transcript reads may lead the live event queue; only the uncovered delta suffix
is forwarded through the existing text mapper. Offsets belong to message/part
identity, survive active selection, and clear on message removal or service change.
No text-equality deduplication is used across distinct parts.

OpenCodeClient retains complete assistant stream text per message without the former
4,000-character cutoff. The same text owner supplies finalization and snapshots;
canonical final reads still replace accumulated text after identity validation.

Windows service identity remains owned by the native Job adapter. If the named
Job is absent and opening the root PID is denied, a bounded read-only WMI query
may prove PID reuse through a creation-time mismatch exceeding timestamp precision.
Only that combined evidence reports stopped; unavailable or matching identity
remains unknown. No unrelated PID is opened for termination or adopted.

Session selection retains the original active TurnState identity, native user and
assistant anchors, and the original send completion waiters for each allowlisted
in-flight session. Reset rearms their rescue timers without resubmitting prompts.
Final resolution resumes the owning send, including in the background; selection
does not replace its owner or orphan its completion continuation.

Chat selection clipboard actions are owned by the feature controller. Only a
selection wholly within chat and outside editable controls can issue an explicit
copy request. Context-menu actions capture text and session together and expire
on selection-owner changes. The utility boundary validates owner/text bounds and
writes through the VS Code clipboard API; it never reads the clipboard or changes
messages, drafts, focus ownership of other sessions, or paste/image handling.

A native subagent call with an explicit reused sessionID triggers a read-only
identity check through the captured V2 binding. Only a direct child in the same
workspace and current parent turn is registered. The existing child lifecycle
owner reopens finished children; active child state is preserved. The existing
Sidebar progress owner resets terminal display fields for the new invocation.
Parent tool completion reconciles native child terminal evidence. Selection,
permission boundaries and historical card ownership are unchanged.

For OpenCode 2 OpenAI quota reads, the selected V2 transport projects only the
single active OpenAI OAuth account from credential.list into ModelQuotaService.
Secrets remain inside the extension and are never sent to Webview, persisted or
logged. Native absence/failure never falls back to an obsolete host auth.json;
OpenCode retains credential refresh ownership. OpenCode 1 keeps file auth. Only
bounded reason codes, not provider response bodies, enter quota diagnostics.

Finalization reads the explicit canonical assistant record once before chatDone.
OpenCodeClient verifies session/message/turn/service ownership and replaces its
accumulated streaming text with the full final text. The coordinator sends that
same text with the final ID; Webview applies it only after accepting that final,
clearing stale presentation segments. Incremental snapshots read the same owner.
A failed exact read does not promote a temporary preview to authoritative text;
no transcript scan, model request or history rewrite is introduced.

OpenCode 2 changelists obtain their authoritative paths from the native turn-diff
endpoint using explicit root/latest-append user IDs. The transport adapter owns
wire validation; OpenCodeClient owns workspace normalization. No failed read may
fall back to the newest turn or all workspace changes. OpenCode 1 keeps its
message-summary diff path. Both feed the existing Git commit/binding/emitter and
Undo/Restore owners. Restore checks command success and verifies actual files
before publishing success or advancing the session base.

Restored child cards are reviewed by their displayed session identities, separately
from runtime registration. A bounded, read-only request verifies direct parent,
workspace, service binding and native execution outcome. Returned terminal facts
are an ephemeral per-session display projection applied to all owning bubbles;
they never register children or rewrite snapshots. Completion timestamps fence
newer continuations; repeated hydration and stale progress cannot revive old cards.

Switch-back hydration recognizes explicit delivered append IDs on the active root
as parent identities of the same live presentation. It never folds unrelated turns
or infers ownership from matching text. Selection also refreshes only registered
native children with terminal session outcomes; fresh transcript finality and the
existing binding/child guards own terminal transitions. This does not finalize the
parent, enumerate historical descendants, or alter persisted snapshots.

Native interaction discovery treats location-wide lists as hints. It queries the
original session endpoints for the parent, active descendants and previously
pending owners, verifying ancestry before child reads. This restores permission
and question cards after reload without enumerating historical child transcripts.
Original request identity, workspace validation and fresh review tokens still
govern replies; no permission is inferred or auto-approved from Supervisor health.

Inline wait metrics join the panel controller's current authenticated observation
by parent session, child session, execution and task attempt. This is a read-only
display projection, not a second writer of tool execution state. Selection epoch,
connection state and a five-second freshness bound fence reuse. Panel observations
refresh this projection without model calls or extra polling. Tool-only subagent
updates reconcile call-keyed rows locally; text, topology or lifecycle changes
fall back to normal rendering. Timers keep their original deadline and cannot
remove an unrelated parallel tool node.

After native foreground finalization, BackgroundRoundReader owns the background
card even when the foreground tool mapping has expired. Mounted process waits
also read the selected Supervisor panel’s validated samples by parent, child
and execution ID. The parser verifies the current task attempt. The panel uses
the original observation time and sample age for expiry. Sample refreshes touch
only the tool label and never update the saved round, watchdog or turn lifecycle.

Process-wait metrics originate in the plugin's owned execution samples and travel
through tool progress metadata to the existing session/message/call-keyed subagent
tool owner. The renderer displays only the bounded summary and does not infer
process health from an ongoing wait or manufacture CPU/runtime data.

Subagent tool completion remains immediate in the canonical owner. The first
terminal transition from a locally observed active call supplies an immutable
settled timestamp; completed-only replay never creates a dwell deadline. Rendering retains
that tool group for two seconds, with a timer scoped only to its captured DOM node.
Replay never extends the deadline and child/parent finality still removes cards.
Collapsed subagent text keeps natural short height with a five-line cap without asynchronous
measure/clamp passes; explicit expansion retains the live full text.

Markdown file URLs and drive paths normalize to inert encoded fragments before
Markdown validation and HTML sanitization. The existing assistant file/image
controller converts those fragments to the local open/resolution protocol after
sanitization. This is shared by both backend families; it does not enable file
navigation, weaken unsafe-scheme filtering, or bypass workspace file checks.

Final snapshot text is resolved by canonical assistant message ID: the client-owned
reconciled text takes precedence over that exact message's delta buffer. A known
message ID must never fall back to the turn-wide stream, which may contain multiple
assistant generations. Missing final text does not prevent persisting the local
user prompt. Existing finalized snapshot records remain immutable; this transition
does not repair historical snapshots by merging remote history.

Question and permission review are separate projections of server-owned pending
requests, keyed by original session and request ID. Reload queries those requests
again rather than restoring actionable cards from chat snapshots. Updated details
replace the same request; settled requests leave the queue. Invalid or foreign-scope
observations block stale decisions, and responses revalidate their review tokens
against the current server state before routing to the original child session.
Native permission requests without a source are valid server-owned interactions:
the native adapter explicitly marks this provenance and the review owner displays
their action, resources and metadata without inventing a tool identity. Legacy
requests and unknown native source variants retain the existing verification gate.

## Dual OpenCode protocol adaptation

V2 bounded history reads start newest-first, retaining enough preceding records to
resolve the selected assistants' user/synthetic anchors before projecting the
chronological suffix. Control records do not consume the visible-message limit;
idle/active execution evidence retains its existing authority. Exact diff and
permission tool lookups use the single-message endpoint, validate its identity,
and never scan the transcript or infer an idle boundary. Full exports remain
complete. Response-bound retries keep the same cursor; page sizes recover only
after sustained small pages to avoid repeatedly downloading large adjacent outputs.

Current native owner integration and validation evidence are recorded in
[OPENCODE-2-COMPATIBILITY.md](OPENCODE-2-COMPATIBILITY.md) and
[OPENCODE-2-WINDOWS-ACCEPTANCE.md](OPENCODE-2-WINDOWS-ACCEPTANCE.md). The foundation
paragraphs below describe earlier checkpoints; they are not the current routing
status. There is still one session/turn owner and no version allowlist.

The runtime release label is diagnostic metadata, not an allowlist. Fixed upstream
versions are reproducible test fixtures only. The first fixture is OpenCode 2.0.24,
tag e7a34f09bfd9134dfade5a8ddb843f7030bc9a69. Existing 1.x behavior remains the
compatibility oracle; a fixture identity alone does not certify every 2.x release.

Implemented foundation on 2026-10-16: BackendSessionPort describes session,
paginated transcript, inbox admission/delivery/cancellation and execution
interruption as distinct operations. V2SessionAdapter implements the native V2
operations through a bounded V2Transport that never retries or changes protocol.
V2Codec preserves native control records, parallel tool identity and unknown record
kinds without deriving finality. V2EventAdapter parses native session/execution/
step/tool/inbox facts without introducing a second state writer. Mutation timeouts,
superseded responses and malformed success acknowledgements remain ambiguous.

The isolated probe script can run --session-contract against an explicitly supplied
V2 native binary: it creates and removes one empty fixture session, reads history
and inbox, and verifies the matching real SSE session-created event. It sends no
prompt, steering or other model-triggering operation. Both V1 identity and V2
session/event fixtures pass; policy/mutation failure scenarios use mocked HTTP.
These adapters are not yet selected by the production GUI. Routing remains V1
until the owner integration, interaction adapters and lifecycle gates below pass.

### Contract and ownership

2026-10-16 continuation: V2ControlAdapter implements native model/agent catalogs,
validated explicit selections, session rename/removal/fork, compaction admission,
and separate staged/cleared/committed revert operations. V2InteractionAdapter
retains permission action/resources and typed form option values, conditional
field visibility, original session ownership and settled state. These ports remain
unselected in the production client. The isolated session fixture additionally
verifies catalog/active reads, rename and form reply without a model request.

Independent subagent tool presentation is production-wired for identity-bearing
ChatEvents. SidebarProvider's existing subagentProgressBySession entry is the sole
owner of its tool collection; updateSubagentTools is a pure transition helper.
The stable key is child session + assistant message + call ID. Terminal updates
cannot regress; all active calls and up to 32 settled calls are retained. The
renderer projects those rows with independent state colors. Legacy events without
call identity retain their existing latest-tool presentation. This change alone
does not enable V2 execution, reconnect hydration or Supervisor V2 loading.

Keep one UI and one session/turn/history implementation. Introduce two transport
adapters behind a narrow domain port: identity/capabilities, session operations,
history, execution events, interactions, compaction, and revert. Version branches
belong only in adapter construction, never in Webview rendering or feature owners.
Do not emulate a V1 endpoint with renamed V2 JSON when their effects differ.

OpenCodeServerController retains connection and process lifecycle ownership. A
protocol binding belongs to that captured service generation and workspace; it
is invalidated by service replacement, authentication changes and workspace
changes. Discovery must not write session state. No process-global adapter cache
may mix windows, profiles, workspaces or credentials.

ProtocolNegotiator recognizes validated identity response shapes using bounded,
authenticated, read-only requests against the selected loopback origin. In the
real 2.0.24 fixture, /global/health returns HTTP 200 HTML, so status and path alone
are not proof of health or protocol. /api/info returns the V2 identity. A 401/403
is an authentication failure, never permission to try other credentials or ports.
Negotiation never sends prompts, creates tasks, installs plugins or restarts a service.

Discovery establishes a protocol candidate, not full feature compatibility. Each
adapter validates its read DTOs and advertises separate capabilities. Unknown
capability is distinct from supported and unsupported. OpenAPI can corroborate a
route, but cannot prove behavior. Unknown extra fields are ignored; missing owner
IDs, unknown terminal states or incompatible critical types fail the affected
operation. Do not coerce unknown state into idle, completed, empty requests or zero
processes. A failed interaction endpoint blocks changes that require verified idle.

### Preserve semantic distinctions

- Prompt admission is not assistant finality. V2 durable inbox identity, delivery
  and execution outcome need distinct domain results; a 200 response cannot
  finalize a turn. Capture IDs before sending and reconcile ambiguous admission
  rather than redispatching with a fresh ID.
- Provider streamed/completed, tool success/failure, step completion and session
  idle/interrupted are different facts. Parallel tool identity is session plus
  assistant-message plus call ID. Never use one global current-tool field.
- Native V2 background subagent completion is not parent completion. Foreground
  and background dispatch are explicit modes, preserving the user's ongoing-work
  contract. Native subagent notifications should have one owner; Supervisor must
  not duplicate them.
- Live events can be missed after disconnection. Reconnect hydrates the owning
  session from authoritative history and active execution, deduplicates by durable
  identity, then resumes live projection. Replayed history is not new progress.
- V2 steering and queued input cannot be silently substituted for V1 append.
  Their acceptance, delivery, canonical message binding and user-visible behavior
  need differential traces before switching the production path.
- Interrupt acknowledgement is distinct from local execution stopped, pending
  inbox cleared and external processes stopped. Unknown native or escaped process
  coverage blocks overlapping recovery.
- Keep snapshots owned by the existing persistence boundary. Backend protocol
  changes do not rewrite saved history, merge unrelated IDs or infer Undo range.
  V2 staged/committed revert needs verified file effects and cannot be replaced by
  one renamed V1 request.
- Compaction is a control operation with its own outcome. Do not convert its
  summary into an assistant answer or silently change the selected/free model.

### Queued append steering

For a verified V2 inbox capability, a pending user item with delivery=queue gets
a compact Steer button immediately beside its Queued label. V1 and capability-
unknown connections do not show an actionable control. The backend's durable
inbox ID is distinct from the optimistic client message ID and must be present.

The command carries captured sessionId, inboxId and service generation. The
Extension rechecks capability and pending ownership, then sends exactly one
PATCH /api/session/:sessionID/inbox/:inboxID with { delivery: "steer" }. It does
not resend the prompt, create a replacement message, or abort a running tool.
Steering takes effect at a safe execution boundary, not immediate interruption.

While submitting, disable the owning button and show Steer pending. Backend
confirmation changes only delivery to steer; do not mark the message seen/applied
until delivery evidence arrives. On an ambiguous timeout, refresh this inbox item
instead of blindly retrying the mutation. A conflict caused by concurrent delivery
refreshes authoritative state and removes the obsolete button without resending.

Reload and session switching derive button availability from the owning session's
fresh inbox projection; an old DOM node or cached Queued label cannot authorize
an operation. Tests must include rapid double click, two queued messages, delivery
racing with the click, timeout reconciliation, switching A/B while PATCH is pending,
service replacement, reload, unsupported capability and unchanged V1 behavior.

### Supervisor packaging boundary

Share supervision policy and process tracking, but keep separate V1 and V2 plugin
entrypoints: their loader, registration, permission and interruption contracts are
different. Never import both SDK runtimes merely to choose one after loading.
Release assets must advertise protocol family and checksum. GUI selects the asset
for the verified backend, preserves custom sources, and leaves configuration
unchanged when the matching asset is unavailable. One package-owned version feeds
lease, handshake and snapshot; automated release tests compare all three.

### Additional V2 acceptance coverage

The protocol audit on 2026-10-16 identified these required adaptations beyond
endpoint discovery, the Steer button and a parallel-tool list:

- Native V2 prompt delivery defaults to steer. The ordinary Append-to-Queued UI
  must explicitly submit delivery=queue. The Steer button changes that same inbox
  item; it does not create a second user message.
- Keep inbox admission, delivery, cancellation and assistant processing separate.
  Existing V1 finalized-append normalization must not mark a V2 queued item applied
  merely because it has a canonical ID or the parent assistant finalized.
- Stop/interrupt and cancel queued input are distinct commands. Interruption does
  not erase pending input. Reconnect must show retained queued items so a future
  resume cannot silently execute work the user thought was discarded.
- Render typed history entries: assistant, user, synthetic, shell, compaction,
  idle, model/agent selection and location changes. Only appropriate transcript
  content becomes a chat bubble; control records still participate in identity and
  lifecycle. Preserve order/cursors across message pages and snapshot boundaries.
- Distinguish provider streamed, tool settled, step ended and execution terminal.
  One assistant may have several concurrent tool calls; do not total tokens/cost
  repeatedly when the same message is hydrated or its tool metadata changes.
- Pending forms are richer than V1 questions: typed number/integer/boolean fields,
  multiselect values versus labels, conditional visibility, required/hidden fields,
  constraints and external links. Reuse the card appearance, not the old answer
  serialization. Non-session/global form ownership must never be assigned to the
  selected chat session. Do not auto-answer hidden/unknown fields by guessing.
- Model and agent selections have session operations and persisted history. Bind
  the intended selection to its queued request and define later selection changes
  explicitly; never silently replace a missing model with a default/paid model.
- Prompt files, agent mentions and skills use typed attachments. Preserve URIs,
  display names, selection context, identity and failed-send drafts; do not flatten
  every attachment into user text or conflate a file URI with an HTTP URL.
- SSE is server-wide and location-bearing. Validate workspace/location plus session
  ancestry and service generation before routing background events or interactions.
  Moving/reloading a location invalidates its capabilities and subscriptions, not
  the canonical IDs or a different location's session state.
- V2 location.reload rebuilds all loaded locations and cancels pending permission/
  form requests. It is not a harmless single-project settings refresh. Supervisor
  installation/reload must use the existing activity/ownership checks and recover
  interaction state; it must not invoke this operation as an automatic workaround.
- Process restart may resume claimed native execution. Old durable execution/tool
  records remain historical, never a license to redispatch the same side effect.
  Native child completion notifications, foreground joins and Supervisor monitoring
  must not create competing completion owners.
- Platform CLI wrappers, service PID/listener ownership, generated passwords,
  plugin config/agent rule formats, upgrade/downgrade and matching release assets
  require separate tests. Do not migrate global agent rules or user data implicitly.

### Delivery gates

1. Freeze V1 tests and reproduce both identities with isolated, credential-free
   profiles. Add false-success HTML, newer release labels, authentication, timeout,
   stale-generation and malformed-response tests. No production routing change.
2. Implement typed V2 session/history/event port and differential send/stream/final,
   parallel-tool, error and interruption traces. Verify A/B/C interleavings,
   duplicate events, delayed final and reconnect without model calls.
3. Adapt permissions/forms, compaction, append and revert individually. Unsupported
   operations must report capability errors without sending a mutation. Side-effect
   timeouts never trigger a protocol fallback or blind retry.
4. Adapt Supervisor's V2 plugin entrypoint and release asset selection. Test native
   foreground/background children, stall decisions, stop evidence and partial work.
5. Run V1 and V2 contract suites, original regression gates, real isolated server
   fixtures and the manual UI matrix before enabling V2 in a release installer.
   A passing identity probe alone is never advertised as full compatibility.

Model-call acceptance remains separate and requires explicit authorization. During
development, do not change global configuration, user databases, ordinary services,
GUI release number or existing plugin installation. Work remains local unless
publication is explicitly requested.

This document describes the ownership boundaries on `refactor/modularize-large-files`.
The entry files remain compatibility/composition surfaces; extracted modules must not
create a second writer for their host state.

## Extension ownership

| Capability | Module owner | Entry responsibility |
| --- | --- | --- |
| Models, variants, quota | `src/models/ModelQuotaService.ts` | Construct service and forward results |
| OpenCode process and transport | `src/transport/*` | Supply workspace/configuration and lifecycle callbacks |
| Server-event interpretation | `src/events/OpenCodeEventMapper.ts` | `OpenCodeClient` retains lifecycle stores; mapper preserves event/side-effect order |
| Webview chat-event adaptation | `src/events/SidebarChatEventHandler.ts` | `SidebarProvider` retains session and finalization state |
| Webview command protocol | `src/webview/SidebarWebviewController.ts` | Required VS Code provider method delegates once |
| File changes and diff | `src/changes/*` | Compose persistence, extraction, emission and viewer services |
| Snapshot persistence and delta proof | `src/history/SnapshotStore.ts`, `SnapshotDeltaPlanner.ts` | Choose the active session and provide canonical records |
| Snapshot-first initialization | `src/history/SidebarSessionInitializer.ts` | Own handshake lifetime and pass the current Webview identity |
| Continuation and finalization | `src/continuation/*` | `OpenCodeClient` owns turn maps; coordinators resolve identity and freshness |
| Undo/restore | `src/undo/*` | Route explicit session/operation identity and publish verified results |

The large event/controller adapters receive their owning entry instance as an explicit
compatibility host. This is intentional: moving the implementation must not move the
canonical Maps, timers or VS Code lifetime objects. Contract tests freeze the one-hop
delegation and representative ordering behavior.

### Sidebar command-family composition

`SidebarProvider` is the sole composition root for the Sidebar command protocol. It
constructs the Utility, Session, Turn, Undo, and Lifecycle controllers once, binding
each controller to its own narrow family host. The provider then supplies
`SidebarWebviewController` with a pre-bound `SidebarWebviewDependencies` object; the
dispatcher never receives the provider itself and does not receive a host argument
when handling an individual message.

| Command family | Controller and bounded host | State ownership |
| --- | --- | --- |
| Utility/search/model/file/interaction | `UtilityCommandController`, `UtilityCommandHost` | Provider domain methods own model, mode, search, attachment, file and interaction effects |
| Session | `SessionCommandController`, `SessionCommandHost` | Provider domain methods own selection, creation, deletion, history loading and snapshot-timeline state |
| Turn | `TurnCommandController`, `TurnCommandHost` | Provider domain methods and continuation owners retain per-session turn, append and cancellation state |
| Undo/Restore | `UndoCommandController`, `UndoCommandHost` | Provider and `src/undo/*` domain methods own operation identity, canonical ranges, segment state and verified file restoration |
| Lifecycle/liveness | `WebviewLifecycleController`, `WebviewLifecycleHost` | Provider lifecycle methods own panel identity, handshake, rescue, timers, visibility and disposal |

`SidebarWebviewController` is consequently a narrow protocol edge. It configures the
Webview, registers message/visibility/disposal listeners once, parses and logs inbound
messages, and routes each message through the pre-bound family handlers in a fixed
order. It owns no cross-family registries and does not compose the family hosts into a
larger interface. Domain state remains behind provider-owned methods, so extraction
changes call location without creating a second writer.

## Webview ownership

| State or behavior | Module owner |
| --- | --- |
| Model selection | `webview-src/features/models/*` |
| Composer attachments/context/input | `webview-src/features/composer/*` |
| Header state and rendering | `webview-src/features/header/*` |
| Normal and Smart Search state/navigation | `webview-src/features/search/*` |
| Changelist rendering/events | `webview-src/features/change-list/*` |
| Segment topology | `webview-src/features/segments/segment-topology.ts` |
| Undo request construction | `webview-src/undo/undo-request-controller.ts` |
| Session store and hydration flags | `webview-src/continuation/session-store.ts`, `hydration-state-controller.ts` |
| Cross-session routing | `webview-src/continuation/session-event-router.ts` |
| Metadata render coalescing | `webview-src/continuation/session-render-scheduler.ts` |
| Append snapshot lifecycle | `webview-src/continuation/append-snapshot-controller.ts` |
| Message DOM rendering | `webview-src/rendering/message-renderer.ts` |
| Virtual window and scroll policy | `webview-src/rendering/*` |

Virtualization owns only the mounted DOM window, measurements, anchors and spacers.
It does not own messages, segments, changelists, hidden state or active turns. The
message renderer receives live getters from `media/main.js`, preventing session or
undo state from being captured at module initialization.

### Message renderer capability boundary

`webview-src/rendering/message-renderer.ts` receives a bounded
`MessageRendererHost`, not the global Webview object. The ordinary-JavaScript
`media/main.js` facade supplies live read-only capability getters for the
renderer's message, session, segment, append, undo, DOM, and presentation
needs. Renderer dependencies are type-checked in TypeScript and the real
facade shape is covered by a runtime contract.

The renderer records a message ID only after its root is accepted by the
append capability; rejected, missing, thrown, and early-return paths remain
retryable. Segment-toggle and undo rerenders use the explicit
`requestRerender` capability, and duplicate-render warnings use the explicit
`logWarning` capability. The renderer does not access the global rerender
backchannel or `console` directly.

This boundary does not alter virtual transaction/coordinator ownership:
`media/main.js` remains the owner of virtual reconciliation, measurements,
scroll anchors, safe-shell behavior, and recovery/prepare-commit-abort logic.

### Wave 2 planner and identity boundaries

Wave 2 moved pure decisions to the changelist materialization, append root/status,
segment topology, and hydration integration planners. The append planner is limited
to selecting an append root and resolving monotonic append item status, including
update-winning duplicate collapse. It does not own acknowledgment binding, alias-map
writes, or general identity migration.

Broad local/tmp/server identity rekey remains in `media/main.js`, including
`handleUserAckBindMessage`, `replaceKeyEverywhere`, and
`rekeyKeyedChatPresentation`. That compatibility path still coordinates identity
across messages, timelines, segments, Undo, turns, search, subagents, append state and
presentation. Its keyed presentation roots and the virtual transaction, measurement,
anchor, safe-shell, recovery, and prepare/commit/abort coordinators remain frozen.

## Critical invariants

- Snapshot data is applied first. Only a proven newer suffix may be appended; an
  unproven boundary remains non-authoritative until the full-repair path proves it.
- A fork snapshot starts at the child branch boundary. Parent history remains in the
  OpenCode backend context but is neither rendered nor duplicated in the child
  snapshot; fork-origin metadata provides navigation back to the parent session.
- Export failure does not disable snapshot persistence for subsequent local events.
- Background-session events update that session's store and never mutate the current
  session DOM.
- Changelists retain their canonical message anchor and timeline order.
- Undo/restore routes explicit session, operation and canonical message ranges; UI
  visibility cannot replace the Extension's more complete range.
- Restore success represents both message restoration and verified workspace/Git
  restoration. Conflict ownership must match before retrying.
- Nested segment expansion preserves canonical order and never appends nested members
  to the end of the chat.

Segment members remain suppressed at the top level while either collapsed or
expanded; expansion renders them inside their owning card. History synchronization
must not expose them a second time. Merged discarded children replace their member
messages at the original position inside that card. Restoring the outer segment
reinstates those child placeholders without making discarded work restorable.
Segment controls capture the message's session owner, and restore checks the live
turn/segment eligibility again before dispatch. The Extension also rejects a
persistently discarded segment, including a stale conflict override.

An unapplied undo cannot replace the client's previous segment. An unapplied
restore cannot clear persisted segments, mark changelists restored, or report
success. Direct full-segment restore uses the forced file path only after an
explicit conflict override; ordinary restore preserves conflicting manual edits.

The regression matrix includes create/update/delete files and an untouched user
Git index; consecutive undo and restored engine state; conflict preservation and
explicit override; collapsed/expanded members during history synchronization;
nested discarded ranges after hydration; duplicate restore acknowledgements;
session switching before a control click; and active-turn restore rejection.

Internal Git path batches are bounded by both path count and a conservative Windows
command-line length, including repository arguments. Launch errors return a failed
result and stop later batches, allowing baseline failure to disable Undo explicitly
instead of leaving initialization pending. A missing pre-change baseline cannot be
reconstructed by snapshotting the already modified workspace.

Baseline discovery also normalizes paths returned by the user's Git index: tracked
`.opencode` state is excluded even if it is already tracked in the user repository.
Ignored-file recovery checks all candidates in one NUL-delimited Git stdin query,
not one subprocess per file. Unexpected initialization errors become explicit
failure results. A slow-preparation notice never releases the composer while the
pre-change baseline is still pending; only its actual success/failure does so.

V2 history queries retain native opaque pagination. For Windows drive/UNC workspaces,
the adapter filters each page by normalized Windows directory identity locally,
because native exact-string directory filters can omit sessions created with a
different drive or directory casing. Foreign or missing locations are excluded;
an empty filtered page retains its native next cursor. POSIX queries keep the native
case-sensitive directory filter.

## Side questions

The rightmost header entry toggles the panel in both directions. A pointer-down
intent survives focus changes during a header click, and internal pointer/focus
transfers never count as leaving the panel. `SidePanelVisibility` owns the animated
visibility epoch, respects reduced motion and bounds completion when a backgrounded
Webview defers animation callbacks. Interrupted close animations cannot hide a
reopened panel. Model and variant controls reuse the public model controller with
a separate model state and intercepted local selection messages; they never send
the main window's setModel/setVariant commands. Choices are scoped to a discussion,
persisted with drafts and passed explicitly to its next model call. Send/stop reuse
the main icons and button classes. Collapsing does not cancel generation.

### Display preferences

The Settings menu adopts the stable `supervisor-settings-slot` from the page shell.
The Supervisor module retains sole ownership of its switch, acknowledgements and
busy locks; moving its DOM host adds no preference writer or duplicate switch.
The Goal composer entry anchors to the variant control independently of Supervisor.
`media/main.css` owns shared floating-surface tokens: a 50% theme background with
9 px backdrop blur, subdued borders and shadows, and fully opaque content. Menus,
history, side panes, floating question cards and Supervisor consume these tokens.
Unsupported backdrop filtering, reduced transparency and forced colors use solid
surfaces. Supervisor's Settings description explains supervision, restart and locks.

`webview-src/preferences/panel-contrast.ts` owns only a per-panel background
projection. The stylesheet's `--oc-panel-base-opacity` remains the baseline owner.
Visible surfaces sample their covered DOM backgrounds and small cached thumbnails
of already loaded images; contrast uses the actual theme background, panel text
and description colors, including text alpha. Faint chat shading and text-only
filters do not count as unreadable media. Translucent groups blend once over
their backdrop. The primary text target remains unchanged. Muted descriptions
allow a modest contrast loss on ordinary chat backgrounds and return to the
full theme target as contrast worsens. Hidden panels discard old overrides.
Bright images under dark themes
and dark images under light themes increase opacity independently per panel.
Unreadable/cross-origin or live media uses conservative contrast bounds without
fetching, changing CORS, taking screenshots or contacting the host/model. Reads
are bounded and coalesced; relaxation waits for stable evidence and scroll idle.
Background-color-only animations preserve panel motion/visibility and layout.
Accessibility modes clear overrides and retain the existing solid fallback.
No session, history, scroll, task or preference state is written. The real-browser
matrix is `node scripts/panel-contrast-browser.cjs`.

`src/preferences/UiPreferences.ts` owns validated, serialized VS Code configuration
updates for `opencode.diff.autoOpen` (default true) and
`opencode.chat.temporaryHistory` (default false). The header dropdown immediately
projects effective settings, including external configuration changes. Automatic
diff entry points and late-event fallback consult the setting before opening or
marking a preview shown. File tracking, commits, changelists, manual diff links and
rollback retain their existing behavior.

`webview-src/preferences/temporary-history.ts` owns only window-local active
presentation fragments, keyed by explicit session/message and backend generation.
Streaming snapshots replace the same phase; accepted alias handoffs migrate the
view, and tool statuses never become assistant prose. The renderer and keyed
fingerprint both use the same derived display. Both modes discard temporary text
on authoritative finalization; sealed text, snapshots, turn flags and native
history never acquire this display buffer. Independent background rounds use a
separate presentation key and close on their own final. No model requests are
introduced by these settings. The separate preference bundle is capped at 16 KiB
/ 6 KiB gzip and participates in deterministic builds and VSIX content checks.

The existing header usage owner writes the actual bounded percentage to an SVG
path-length ring. Hover or keyboard focus expands the same button into percentage
and Compact; disabled/running compaction gates remain authoritative.
This adds 256 bytes of gzip allowance to the feature bundle (20.25 KiB total),
while retaining its existing 61 KiB raw ceiling.

The Side question action captures the selected assistant excerpt and its explicit
source session/message IDs. It never submits a prompt into the source session or
changes its selection, busy flags, canonical history, undo or snapshot data.
`src/side-question/SideQuestionService.ts` owns each independent discussion, request
identity, stream generation and workspace-state persistence. Context is a captured
excerpt of the original answer, not a live mirror of main-session history. The
selected excerpt is retained; surrounding context and prior discussion sent to the
model have bounded budgets. At most 32 discussions remain open, with an explicit
limit message rather than automatic deletion.

Each submitted question uses the existing OpenCodeClient chat lifecycle in a
separately registered temporary session, with the currently selected model/variant
and the plan agent. The existing SmartSearchSessionRegistry suppresses internal
events from ordinary history and owns failed-cleanup/orphan retries. Session lists
filter registered internal sessions. A verified canonical final replaces streamed
presentation, then the temporary backend session is deleted; the local discussion
remains. The side prompt permits available read-only workspace search, file reads
and image/figure viewing, resolving relative paths in the current workspace. It
requires actual inspection before claiming to have seen a file, and continues to
prohibit file generation/modification, project command execution and delegation.
The plan agent and existing backend permissions still determine tool availability.
No model call occurs when opening, switching or restoring a tab. Interactive
tool requests end the side answer with an explicit error and do not gain approval.
Stopping/deleting a discussion targets only its temporary session. Reload restores
completed answers and marks an interrupted answer instead of replaying it.

`webview-src/side-question/` owns only validated projections, selected tab, drafts,
unread marks and panel visibility. Revisions and removed-ID tombstones reject stale
updates. It reuses the main sanitized Markdown controller, including code-copy and
file reference enhancement. Tabs project creation order newest-first without
reordering on stream updates. The selected excerpt uses the same sanitized
Markdown/math renderer as side answers, keyed by its original Markdown text;
rendered formula text never overwrites the captured quote or triggers rerendering
on unchanged answer updates. Horizontal navigation and active-tab reveal belong
to `side-question/tabs.ts`. Arrow controls replace the visible scrollbar, and
hover/focus close buttons route the exact discussion ID through the existing delete
owner without selecting another discussion. Source/delete icons share one button
size and rounded SVG strokes. Narrow views use a floating panel that collapses on
outside focus/blur; views at least 1000 CSS pixels wide reserve a right-hand pane.
Collapsing never cancels generation; only explicit navigation to a source can move
the main view. The separate bundle has a 24 KiB / 8 KiB gzip budget and participates
in build/watch, deterministic hashing and VSIX content checks.

`node scripts/side-question-browser.js` exercises the actual selection toolbar and
compiled panel at narrow/wide sizes, streaming, collapse/reopen, Markdown, tab/draft
retention and reload, with a simulated model transport. Model interaction remains
separately covered by service tests and the existing V1/V2 client contract suites.

## Validation and manual UI checklist

Automated gates are Jest, extension TypeScript compilation, deterministic Webview
bundles, bundle size checks and VSIX content policy. After merging or rebasing, manually
verify:

1. Reload a long session: snapshot content appears in the same order, the proven newer
   suffix follows it, and `Loading history ...` disappears.
2. Switch between a streaming and an idle session: no render oscillation; returning to
   the streaming session shows its current turn.
3. Search a long session, navigate matches, then drag the scrollbar quickly and jump to
   the bottom; the Webview remains populated.
4. Undo a range containing changelists and nested segments, expand it, restore it, and
   verify both message order and real files.
5. Confirm code-block Copy, attachment send, Smart Search temporary-session cleanup,
   new-session blank state and changelist anchoring.

## Remaining compatibility surface

`media/main.js` still contains the tightly coupled safe-shell and transactional virtual
reconciliation coordinators. They stay in place because their source-shape and mutation
tests protect gray-screen recovery and anchor correctness, and the rendering bundle is
already close to its enforced size ceiling. Future extraction should use a separate
presentation bundle and live host getters, one renderer at a time, with the same full
regression gates.

A pure render projector/route classifier and an `EventEffect` representation are
future evaluations only. They are not part of the accepted command-family extraction;
either requires a separate reviewed plan and evidence that it simplifies ownership
without duplicating state or disturbing side-effect order.

## Phase 5 explicit Windows service ownership

OpenCodeServerController remains the only service-operation owner. Its existing
OpenCodeServerProcess composes a short-lived WindowsServiceJob OS adapter. Signed,
immutable OpenCodeServiceRecordStore generations are persistence of that owner,
not an independent service manager. Commands only delegate to the controller.

Ownership requires the private profile signature, canonical workspace, service
authentication binding, random Job identity, PID plus OS creation FILETIME, Job
membership and a loopback listener belonging to that Job. An old PID, port or lock
file alone never authorizes stopping. External and legacy unregistered services
remain usable for ordinary chat but are not adopted or stopped.

GUI reload/exit, workspace detach and supervisor disable retain the service.
Start/Stop/Restart Service commands serialize through the existing controller
queue and an OS workspace mutex. Active or permission-waiting execution requires
an impact confirmation (15-second deadline); unknown activity fails closed.
Only proven root exit and zero Job members allow a replacement. Requests target
the captured generation; duplicate operations share work and stale requests fail.
Unknown launch/stop outcomes retain immutable records for diagnosis. No process
name discovery, second service manager or automatic redispatch is introduced.

NormalSupervisorIntegration rechecks launch generation after a live read, including
restarts from another window. Durable notification classification is retained
independently of live authentication. Session, snapshot, final, append, undo and
rendering owners and their contracts do not change.

### Turn completion and send rejection

Quota refresh is ancillary work scheduled only after the owning turn-command lock
has been released. It cannot hold finalization open or turn a completed chat into
an error. ModelQuotaService bounds each default HTTP request to 10 seconds.

SessionComposerStore owns the composer recovery snapshot for an in-transit send,
addressed by sessionId, clientMessageId, opId and tmpKey. sendAccepted releases that
snapshot; sendRejected consumes it once and restores it alongside newer composer
content. The Webview removes only that rejected pair of temporary message IDs;
it does not finish or cancel the backend's existing turn. Stale responses cannot
restore an accepted or superseded submission. No rejected send is retried automatically.

### Compaction-only idle outcome

CompactionOutcome classifies server records without changing message identity or
history. OpenCodeClient owns verification for the captured TurnState and current
user ID: on idle without a real assistant, read recent messages, confirm idle,
and read again. Only a completed summary attached to the same ordinary prompt,
with no subsequent user/control prompt or non-summary assistant, can produce a
terminal error. Cancellation, replacement turns and a newly bound assistant
invalidate the check. The existing error/finalization path releases the request;
the summary never becomes a canonical answer, and no prompt is automatically sent.
Manual compaction compares before/after summary identities to distinguish provider
failure from a verified new completed summary, regardless of HTTP success.

2026-10-16: Native dual-protocol integration is documented in
[OPENCODE-2-COMPATIBILITY.md](OPENCODE-2-COMPATIBILITY.md). Protocol bindings own
transport generations only; OpenCodeClient and the existing session owners retain
history, finality and UI mutation authority. Native controls and typed interactions
do not create a second lifecycle pipeline.

### Verified missing Goal user-root repair

`GoalRootReader` reads bounded native transcript pages to identify the current Goal's
synthetic root by session, Goal ID, source metadata and description. A second native
Goal read fences concurrent replacement. `GoalRootProtocol` proves the insertion
position from contiguous native IDs and visible neighbors; text similarity never
establishes identity. This narrowly permits repairing one missing root inside a
snapshot boundary, while preserving every existing record and their relative order.
`GoalRootSnapshot` refuses hidden/backing records or roots present in undo segments.
It records the native root identity and uses the existing SnapshotStore serialized
write/preservation path, so a stale export cannot erase the repaired root.

The Goal Webview receiver delegates insertion to the existing canonical upsert and
placement owner. Before ordinary sessionData hydration, the same pure preservation
function retains only verified visible roots at proven gaps, closing the late-payload
race. It does not merge arbitrary remote history or mutate undo, Append, assistant
finality or another session. Anchor and detached card template preparation precede
refresh, keeping the viewport measurement contract. The Goal bundle budget is
36 KiB raw / 12 KiB gzip, including this bounded recovery protocol.

`GoalAssistantCardProjection` applies the same detached preparation contract to the
Goal assistant badge and background activity. Each candidate owns a fresh progress
projection with normal subagent controls, and the panel adopts only a published
bubble with the same Goal identity. Aborting preparation cannot move accepted live
nodes. Badge/activity are present before viewport capture and measurement, avoiding
an apparent shrink/grow cycle on otherwise unchanged redraws. Foreground tools and
canonical message text remain owned by the ordinary message renderer.

The existing Goal resume/clock owner also prepares the same detached root before
measurement, including its timing column and control visibility. Preparation reuses
the ordinary sync projection; it does not advance clock accounting or change saved
Goal/message membership. The raw Goal bundle budget is 36 KiB (12 KiB gzip).

### Native independent background rounds

`src/background/` owns read-only background task attribution and notification
checkpoints. A scope is `(workspace, sessionId, user root ID, original final ID)`;
child IDs come from native subagent call metadata (or structured Supervisor output)
and must pass native parent/workspace checks. Ordered transcript proof links child
reports to the initiating scope, independently of later user prompts. A report or
tool-only completion cannot seal an old waiting message. Only a new matching reply,
authoritative idle, resolved invocations and fresh child activity can finish it.
An explicit native `subagent` follow-up with matching input/metadata `sessionID`
shares the outstanding child invocation. Its original root retains report ownership;
later progress-only roots depend on that root and close with their own sealed text
when its verified final arrives, without duplicate result records or notifications.
The reader expands the bounded native prefix to prove continuation origins, even
when only a later scope is restored or a new dependency precedes cached history.
Reuse after a terminal report starts an independent invocation and cannot revive
the earlier result. Reuse without explicit identity proof still fails closed.

The normal and recovered finalization paths register scopes before discarding turn
state. Native main final never fabricates child cancellation. Background reads are
single-flight, every three seconds, without model calls; routing hints are bounded
workspace-state checkpoints, not a second canonical history store. Native event
routing excludes background report executions from a concurrent foreground turn.
`BackgroundSnapshot` uses the existing atomic SnapshotStore and preservation hook
to retain the original immutable prefix, final backing records and current read
receipts against stale exports. Hidden/undo identities reject publication. Failed
reads cannot manufacture completion or trigger a new task. Notifications are
checkpointed and offer an explicit Show result action through normal session
selection. Background observations never steal focus or scroll automatically.

On first hydration, older sessions can nominate their latest visible assistant per
explicit native user-parent binding. These are routing hints only; the same native
proof must succeed before recovery. Existing visible results do not notify again;
newly recovered results do. Active nested descendants keep a round pending, and a
sealed placeholder observed while they run cannot later be mistaken for a final
summary. Its native message ID is retained as a bounded checkpoint across reloads.

An unrelated inbox delivery can wake a foreground completion check before
session idle. The execution window includes the dispatch behind a trailing
child report, even when the next assistant has yet to start. The check requires
the foreground prompt's own terminal reply. Clearing the last interaction
restarts a waiting native turn's watchdog and requests the same proof.
Reused child previews exclude earlier text and tools at the dispatch and input
boundaries. A follow-up joining an active child retains its original invocation.

`background-presentation.ts` derives the original bubble's display before keyed
fingerprinting and normal Markdown/card rendering. It preserves canonical text,
message IDs, busy flags, active prompt, undo/changelist topology and unrelated
bubbles. Background finals have distinct native backing IDs and are filtered from
duplicate top-level display. Hydration restores only verified, visible scopes.
The continuation bundle budget is 69 KiB raw / 20 KiB gzip (measured around 67 / 19
KiB), including bounded receipt validation and persistence/display adapters. Other
bundle budgets are unchanged.

Reverted segments retain native message members as the Undo/Restore authority. The
Undo presentation module derives additional display members from explicit background
round identities, persisted reply receipts and change-list anchors. Hidden-set
reconstruction and expanded segment renderers share this closure, including after
hydration and late card arrival. Display containment never widens the native file
rollback range or persists extra segment members.

### Nested Undo receipts

`UndoSegmentPersistence` owns the shared recursive snapshot normalizer and member
closure used by both Webview topology and extension command handling. Existing
`mergedInvalidSegments` data retains its wire name but now includes all previously
reverted children, including still-restorable ones. Outer Restore must not turn
those children into active message or Git members. Nested cards retain their own
fold state under their captured session; reload preserves the same complete tree.

The global Append send gate calls the canonical append snapshot controller directly.
Composer-local wrappers live inside DOMContentLoaded and are not a global API.
Send-path regressions must preserve that lexical boundary, rather than extracting
both sets of functions into a single test scope.

Background activity pulses are ephemeral per-assistant projections on the owning
session (`backgroundActivityByAssistant`), not a session-wide latest-final marker.
Live child cards use the verified dispatch timestamp independently of the transport
turn. A completed background round cannot suppress a new foreground card bound to
another prompt. A follow-up joining a running child retains its existing progress.

V2 transport resolves child/message ownership through the accepted background
reader; the Webview accepts only a unique visible pending round and its anchor.
Unknown/reused ambiguous children never fall back to the latest prompt. Independent
three-second pulse windows coexist while another foreground prompt is thinking;
local DOM patches and full renders use the same predicate. Hidden/completed rounds
reject stale pulses, and inactive-session updates cannot patch the visible session.
The explicit prompt-scoped flag preserves the original V1 compatibility path.

Supervisor settings are a display preference, independent of task activity. Disabling
stops GUI monitoring immediately without stopping processes or waiting for idle. Enabling
prepares configuration and reuses an already connected plugin directly; only an actual
service activation passes the single existing live idle/process guard. No task-card,
foreground or stale observation lock prevents clicking the preference switch. The
existing service owner still verifies activity and ownership before restarting a service.

Supervisor switch admission reads the authenticated raw process projection directly,
independently of message-attribution fences or title hydration. Same-session concurrent
snapshot reads coalesce within SupervisorReader's existing deadline and capacity limits;
callers receive separate projections. A rejected switch action returns its original flag,
shows its reason in the settings row and VS Code notification, and retains that explanation
across unrelated heartbeat updates until another action acknowledgement or retry.

Process telemetry is independent of chat-message attribution. The panel reads raw
authenticated Supervisor observations, while each subagent tool retains its native
progress timestamp and exact call/execution identity. A panel outage cannot overwrite
a fresh native tool sample. Panel fallback samples retain their actual observation
age; neither polling nor repaint renews a sample timestamp. Expired and future-dated
samples never display live CPU numbers.

Goal runtime cards use that same process telemetry projection. Only running wait tools
with proven child/message/call/execution IDs join a scoped raw Supervisor snapshot;
missing panel data retains fresh native progress, and stale metrics expire. This is
a display enrichment, with no Goal, task, message or process lifecycle transitions.
