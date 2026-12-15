# Asynchronous prompt ownership and recovery

A session may admit another prompt after an early assistant final. The foreground
turn stays sealed; its background result is a projection addressed by the exact
`(sessionId, rootUserMessageId, anchorAssistantMessageId)` tuple. A visible bubble,
latest prompt or elapsed time never establishes ownership. Private task declarations
can resolve eligible presentation ancestry when native links are ambiguous, without
establishing native tool causality. Registered main reports define file checkpoint paths. Semantic inference is removed.

## Authorities and boundaries

| Fact | Sole authority | Consumers |
| --- | --- | --- |
| Native input and invocation ancestry | Native records with confirmed returned child IDs | Live event routing, history projection, background reader |
| Declared presentation ancestry | NativeMessageAssociations, with separate provenance | Live router, V2 history, background reader |
| Foreground admission and completion | Existing session turn owner | Composer, foreground renderer |
| Observed background round | BackgroundRoundReader, serialized per session and binding epoch | Snapshot publisher |
| Accepted result and visible history | SnapshotStore atomic update | Webview hydration, task tags, final answer projection |
| Delivery and retry checkpoints | BackgroundRoundMonitor | Independent delivery and settlement workers |
| Changed-file records and reverted flags | ChangeListStore atomic update | Live cards and reload injection |
| Workspace commits, safety fences and file restoration | GitUndoEngine under repository lock | Undo/Restore handlers |

Live history and background readers share the native tool-frame and pending-child
follow-up predicates. A confirmed follow-up into a pending child retains its
original result owner; a new cross-root dispatch without that evidence remains
uncertain. The background reader validates child ancestry for message routing. File checkpoint
collection does not traverse child histories or infer exclusive file ownership.

See [staged association](staged-message-association.md) for cross-task notification
ambiguity, private task declarations, abstention and file-proof exclusions.

## Publication precedes settlement

Append buttons, composer submission and keyboard submission share the canonical
append snapshot controller's eligibility for the exact session and root. A verified
pending background round remains appendable after foreground finality, including
while another prompt owns the foreground. Foreground-only flags must not override
that decision in the composer; a submission already sending for the same root still
blocks duplicate sends.

V2 file lists have one collection owner, `settleBackgroundPromptChanges`, for
both synchronous and background prompts. The legacy V1 emitter is bypassed for V2.
Progress monitoring continues until native completion; file collection starts only
at that terminal boundary and never publishes intermediate previews.

```text
native final proof -> atomic snapshot acceptance -> Webview result projection
                  -> atomic collection admission (scope + terminal reply ID)
                  -> collect same-task main and child file reports once
                  -> Git ignore filter -> one safe commit attempt -> one file card
```

A version-3 collection receipt (`collecting`, `complete` or `failed`) is persisted
before collection starts. Reload and duplicate discovery reuse it, including empty,
failed or Git-unavailable results. A genuinely newer terminal reply gets its own
receipt. Old version-2 cards are rebuilt once because their workspace-wide paths
are not task ownership proof. Hidden/reverted roots cannot admit collection.
There is no timer retry of collection or Git settlement after this attempt. If the
workspace is busy or Git fails, the file list stays frozen and existing Undo fences
remain; the UI does not promise an automatic later checkpoint. A crash after durable
admission cannot silently start a second scan. Final response delivery retries remain
independent and never call this collector again.

The GUI unions all valid file reports carrying the registered original session/task
ID, from every main reply and child report. A later empty report never erases earlier
paths. Each agent reports only its own work; the main agent is not required to keep
a combined descendant file list. Append, steering and follow-ups preserve the same
original task ID. Empty per-agent reports are explicit rather than omitted.

Collection reads only report text in confirmed child sessions, once at final. Reused
sessions are filtered by the private task ID; explicitly scoped nested dispatches
include grandchildren, and terminal Supervisor dispatch receipts are also recognized.
Child directory/ancestry, paging identity and read bounds are checked, but there is
no mutation-tool analysis, execution-range inference or shared-file ownership proof.
Descending child reads stop before the original task's creation, avoiding older
unrelated history. A read failure retains known files but does not claim a complete
checkpoint. These reads run outside the prompt-admission gate and use no model calls.

The union is normalized to workspace paths, Git-ignore filtered and checked once
for actual changes. Git determines final create/update/delete state, so duplicate
or intermediate declarations do not require model-side reconciliation. Explicit
empty reports create a no-change checkpoint; no valid report stays unavailable.

The report's immutable task identity may use the accepted cached parent proof.
Only a missing root/reply binding requires a parent read (for example after reload).
Checkpoint preparation does not wait for other tasks to finish. Repository writes
serialize briefly with prompt admission; another prompt does not invalidate the
already accepted task report scope or block on earlier history scans.

GitUndoEngine stages only those changed paths, commits and binds root/anchor/final
IDs plus the actual parent commit in one repository transaction. The same map write
clears this task's old pending/unverified markers. New entries use
`reported-sequential`; old maps retain their existing compatibility behavior.

Undo uses checkpoint order, not independent file ownership. A selected range may
include multiple later checkpoints. If a newer active checkpoint lies outside that
message range, Undo is rejected immediately with an explicit newest-first/range
instruction; it cannot silently erase another task. The map records only which
commits were reverted. Restore uses the saved target and source commits and clears
those receipt flags on success, including after reload. Actual workspace-idle,
file-content conflict and verified-restoration checks remain in force. There is no
Undo-time scan of old background tasks and no inferred per-file exclusion for new
reported checkpoints.

`BackgroundProjectionDelivery` separately delivers already-persisted terminal
receipts to the Webview. An acknowledgment must match session, root, anchor, reply
and version. Lost/rejected projections receive at most three sends, 1.5 seconds
apart, without native reads, model calls or blocking foreground admission. Failure
logs the rejection reason and raises attention. Reload/discovery can replay the
durable reply receipt independently of the frozen file card. A later verified summary can
replace an older missing-summary checkpoint; stale settlement completion
cannot retire that replacement.

## Monotonic acceptance

Extension persistence and Webview hydration use the same scope and round policy.
An anchor cannot switch roots. An equally trusted newer observation cannot move
its reply backwards in native order or reopen a terminal phase. Only the existing
explicit ownership-revision repair path can replace an older faulty projection.
Hidden, reverted and backing-only anchors reject publication. Existing backing
records cannot be reassigned to another root or anchor. Unknown observation stays
unknown: root exit, child absence or a timeout is never fabricated completion proof.

A final already accepted by the durable snapshot owner updates its original live
bubble even if a newly submitted prompt is outside that read's native order proof.
When its backing record has no proven timeline gap, the live store retains the
exact round receipt without inserting that record or moving any existing message.
Stale snapshot exports preserve these accepted receipts by the same rule. Fresh
native publication still requires native prompt ownership and a visible, correctly
ordered root/anchor. A different display order among other tasks cannot veto an
owned receipt: when there is no proven gap, persist/project the receipt without
inserting its backing message or moving existing history. Contradictory order among
this task's own proven message IDs, hidden/reverted identities and foreign bindings
remain rejected. Existing streamed backing text is never rewritten by projection.
Task bookmarks reconcile from the accepted session receipt used by the bubble;
a separate completion notice cannot finalize a bookmark while that receipt is pending.

When foreground finalization registers an anchor after all owned child reports,
the reader still publishes its proven terminal receipt. Such an anchor was never
pending at its own native position; that fact must not suppress completion or
disqualify its post-report summary. Active children, undelivered reports and
ownership checks retain their existing completion fences. This also applies to
the first read after reload and does not create a running background task.

The native caches share one stable-prefix predicate: no unfinished assistant or
running dispatch may enter the retained prefix. Mutable records behind a later
text record are re-read. A running dispatch without a returned child identity remains unconfirmed instead of
being treated as a foreground-only final. Same-session background reads are serialized, and binding
epoch checks reject queued and in-flight observations from an old connection.

## File cards, Undo and Restore

ChangeListStore serializes the complete read/modify/write transaction, not merely
the final file rename. Concurrent prompt inserts, settlement metadata and Undo
flags therefore cannot overwrite each other's records or use the same temporary
file concurrently. Legacy continuation collapsing remains supported, while native
prompt-owned cards bypass legacy reparenting. A metadata-only file refresh preserves
an existing reverted flag. Reload injection retains original root and anchor IDs.

Shared or unverified files remain behind the existing independent-Undo safety
fences; this change does not relax them. Repository lock acquisition failure must
release the in-process mailbox, just as an operation failure does, so a transient
filesystem problem cannot permanently block every subsequent Undo or Restore.

Both the anchor and final reply may use registered declared display ancestry to
locate the file card. This does not promote declared file claims into native proof.
Unverified checkpoints remain distinct internal metadata from shared files;
the union is excluded from automatic commit/Undo. Prompt-owned lists do not use red
coloring or file-hover warnings for these flags. Undo confirmation distinguishes
unavailable safe checkpoints from actual shared-file evidence.

## Regression evidence

- Native result refresh behind a later text record; original child ownership on follow-up.
- Foreign root rejection, backwards-result rejection and hidden/backing fences.
- Published final survives file failure and reload through a minimal settlement checkpoint.
- Slow file settlement does not block a newer final in the same session.
- Concurrent file-card updates and Undo flags survive together; other sessions remain independent.
- Real Git selective Undo/Restore keeps unrelated files and the user's index intact.
- Three interleaved prompts complete out of order through file failure, reload,
  stale export, card injection and hidden/Undo rejection.

These tests prove the exercised event sequences, not compatibility with every
future native protocol change. Existing native identity and response bounds remain
in force; unavailable proof is diagnosed and retried conservatively.


## Admission and completed settlement reuse

File evidence reads use a preparation queue that is never awaited by prompt
admission, append or baseline initialization. `WorkspaceMutationGate` serializes
only actual Git mutations, baselines and native admission. Admission increments a
revision before queuing; a file proof prepared before that revision cannot commit
later. Read-only native checks remain outside the mutation gate. The critical
commit section retains shared-file fences, original identity and binding checks.
Queued requests recheck cancellation and their captured turn/service identity.
Background append additionally rechecks whether its original scope is still pending.
Native admission logs distinguish waiting for mutations, entering admission and
receiving acknowledgement, without recording user text.

Successful file publication stores `settledReplyId` on the prompt-owned changelist
record. Reuse requires the exact session-local root, anchor and final reply, and no
pending-settlement flag. This includes read-only and zero-file results; empty
receipt records are omitted from rendered history. A different later reply still
requires fresh settlement. Existing legacy records may be promoted only when the
persisted Git map binds root, anchor and that exact reply to the saved commit and
has no pending fence. File names or a commit hash alone are not success proof.

History discovery skips native rechecks for a saved terminal round with a matching
successful receipt. Restored unfinished checkpoints still retry independently.
The settlement monitor retires only after file metadata publication succeeds; Git
failure preserves the read-only preview and never creates a completion receipt.


## Excluded-file presentation and Undo confirmation

Changed-file cards mark shared or unverified file names in red. Their hover title
carries the ownership warning; the card does not add a full-list warning paragraph.
Undo gathers excluded files only from cards belonging to the selected canonical
forward range. An English Continue/Cancel dialog appears before Undo dispatch or
segment changes, so time spent deciding does not start the Undo timeout. Cancel,
Escape, a changed active session or a changed Undo verdict aborts dispatch. Continue
uses the unchanged Undo checks and never grants force permission or bypasses the
Git ownership fences. Existing reverted notices and file/diff routing stay intact.
Normal bubbles and the bounded safe-shell view use the same confirmation module.


## Native file turns and conservative dispatch evidence

File evidence retains every confirmed dispatch and follow-up independently of the
completion dependency owner. A follow-up can therefore retain the original result
owner without losing its own input evidence. File reads validate child ancestry and
workspace, then page its transcript with identity, cursor and record bounds.

A fresh single-input child has one confirmed owner. Reused inputs are associated
only when the native executed-tool intervals contain exactly one distinct input
each, every input and call is accounted for, and the creation origin is present.
An isolated timed invocation can also establish a single-input child. Missing or
overlapping intervals, extra direct inputs or truncated origins do not guess an
owner. This uses native dispatch/admission facts, never prompt wording, nearest
time, current foreground selection or positional pairing.

Each proven native idle-delimited turn is queried separately with its user ID.
Legacy transcripts without idle markers retain the native next-user fallback.
Inputs joined into one busy period share that turn's file evidence. Historical
file-name equality alone does not establish concurrent ownership; file evidence
compares execution intervals. Unknown child intervals still fence potentially
overlapping work. Owned parent step file records also retain resumed synthetic
work beyond the original user's idle boundary.

Sequential same-path changes need an actual earlier file checkpoint, bound to the
earlier root and saved before the later execution starts. Otherwise the later
root remains fenced. An older settlement with a newer writer cannot capture the
new writer's current contents. Existing persisted fences are never automatically
cleared by this change; legacy ambiguous history requires separate review.

Incomplete evidence keeps settlement pending and cannot produce a successful
receipt. Pending preview files are not automatically labelled as shared: the
existing pending-Undo fence protects them while ordinary file viewing remains
available. Old unverified receipts without the current evidence version are
rechecked. File reads remain outside the admission/mutation gate, so stalled
child reads cannot delay chat, append or baseline admission. Git write protection,
service-generation checks, stale-proof rejection and user-index isolation remain.

## Missing main-agent summaries and bounded status reviews

A delivered terminal child report does not itself become a main-agent final.
The summary must follow the latest owned terminal report and delivered append
in transcript order, even when another prompt retains the active tool frame.
Agent and model selection records after idle do not start a new execution.
When every invocation is resolved, no owned descendant is active, the parent has
an explicit native idle after delivery and its current inbox is empty, an absent
main summary can close waiting with `completionNotice: missing_summary`.
The original native body remains immutable; presentation explicitly says the main
agent did not summarize, with lazy expandable child evidence. The bookmark uses
attention rather than success. Unknown delivery, active work, queued append,
ambiguous invocation ownership or unavailable reads do not manufacture completion.
Dependent follow-up bubbles inherit the missing-summary notice and evidence.

`PromptWatchdog` owns local liveness by `(sessionId, rootId)`. Five minutes without
changed reply/tool/child evidence triggers a read-only status review, at most twice
per root. Repeated polling of the same version is not progress. Native SSE activity
and changed background receipts reset the timer. Permission/forms, an existing
queued review and fresh healthy Supervisor process evidence suppress review.
No model is called during ordinary polling. Reviewing never redispatches or
restarts work and does not bypass permissions.

`PromptReview` uses two deterministic operation IDs and persisted native metadata
to enforce that limit across reload. The private review input retains the original
task ID, remains hidden from user history, and is joined by both history and live
ownership readers. It steers only its current foreground task; reviews of background
tasks queue instead. Visibility, original admission context, service binding and
eligibility are rechecked at admission. Missing original task metadata cannot be
safely reviewed automatically. Native Goal control inputs retain their native path.
A provider stuck inside an unresponsive call may not consume even a steered input;
this feature does not terminate that call or promise a fabricated final.

Foreground replay uses the original prompt for ancestry and the latest delivered
append for the start of the eligible reply range. All registered foreground
appends must be present before a reply can close that generation. A completed
tool-free native final_answer followed by a proven different prompt's child
notification can seal the prior frame without a session-wide idle.

Foreground append now records root ownership before admission, as background append
already did. Definite rejection removes the receipt; uncertain admission retains it
and is not automatically retried. The workspace admission revision invalidates an
in-flight background observation and its delayed atomic snapshot publication. A
concurrent append therefore cannot be sealed by an older completion observation.
File reads stay outside admission; only actual Git mutation takes its gate.

File uncertainty combines all children of a root instead of overwriting older
ranges. Existing rollback fences are unioned when attaching another commit alias.
Current native active sampling rejects newly discovered owned descendants rather
than returning a completion view that omits them.

Regression checks cover missing/ignored reports, active parents/children, inbox
uncertainty, queued append, reload, private-review routing, review deduplication,
stale publication, multiple uncertain child intervals and real selective Git
Undo/Restore. Rendering's raw ceiling is 85 KiB and continuation's is 77 KiB;
existing gzip ceilings remain unchanged for the lazy evidence UI and validation.
Real isolated Luna validation observed three provider responses: initial reply and
two hidden reviews, all retaining the original root; a third review was rejected.
Private evidence: `.lab/marker-probe/watchdog-live-results.json`.

Missing-summary completion may retain the old assistant anchor ID. Collection starts
only after that prompt reaches its terminal boundary, including missing-summary
completion. The v3 receipt records the terminal reply ID and collection state;
reload never retries a completed or failed collection merely because Git was busy.
`settledRoundVersion` remains diagnostic metadata rather than a recurring trigger.

Internal review inputs are notification boundaries, rather than new public user
prompts. When registered task contexts cross, eligible reply declarations select
the owner; a review cannot steal another task's continuation. Bounded history
reads continue until the original review root is present. Explicit cancelled append
receipts are excluded from pending-input ownership after reload.

Native child declarations still support message association. They are not a second
file checkpoint authority and do not gate a registered main file report.

The file-row dot projects checkpoint state without changing ownership: green needs
both bound commit/base IDs, no pending settlement and no per-file shared/unverified
exclusion; amber means no bound checkpoint for that file. A mixed card can therefore
show different dot colors. The persisted card is the source across reload; no Git
poll or additional collection is introduced. File names retain normal link colors.

Undo rejection is an explicit terminal operation receipt (`meta.undoRejected`) with
session and operation IDs. The request owner clears only its matching timeout and
pending maps. The addResponse projection cannot finalize or unlock an unrelated
active chat turn. A timeout means unknown outcome, not a claim of code loss.

After a terminal file collection without a safe checkpoint, GitUndoEngine converts
that prompt's pending marker into a durable unavailable-checkpoint fence. Native
completion and the workspace admission revision are rechecked first, so queued
append or uncertain observation cannot prematurely clear an active writer. Undo
preparation can reconcile old durable terminal receipts through the same path,
without scanning files or collecting a list again. Independent checkpointed ranges
remain usable; the unavailable range stays blocked even under forced Undo. Known
excluded paths and unknown coverage continue to protect Restore.

Undo controls sit outside user bubbles. Mouse focus and focus restoration after the
exclusion dialog use preventScroll, so Chromium cannot reveal those controls by
horizontally scrolling the chat viewport and clipping every message's left edge.
Dialog focus trapping stays local; explicit Undo/Restore navigation keeps its
existing behavior. No periodic scroll reset or global overflow clipping is added.

A pending marker is scoped to its message range, not evidence of present native
activity. For legacy prompt-owned selective Undo, unrelated old/orphan markers do not
block an independently bound checkpoint; selecting the unresolved range remains
blocked. Legacy non-prompt checkpoints retain the global fence. The native client
checks actual workspace activity, refuses unknown service state and serializes Undo
against new GUI admissions. Existing file-conflict and missing-checkpoint fences
remain intact. No orphan history or Git map is deleted to make Undo succeed.

Restore uses the same native workspace-idle and admission gate as Undo. Prompt-owned
restore ranges consult pending/unknown fences for their bound messages; unrelated
orphan markers are not workspace liveness evidence. Legacy shared-path exclusions still apply to legacy maps. New reported checkpoints
use checkpoint order and content conflicts instead of per-file proof exclusions.


## Process metrics in asynchronous child cards

GoalRuntime preserves only the exact child/assistant/tool-call identity, execution
ID, bounded process-wait display text and processObservedAt wall-clock stamp.
The existing background and Goal projectors carry those fields to the same child
card; they do not fall back to the latest prompt or merge unrelated tool records.
Old or future-dated samples render as unavailable instead of displaying stale CPU.
Process output, environment and arbitrary tool metadata are excluded.

BackgroundProgress owns the liveness fingerprint separately from the receipt's
display version. CPU text, sampling timestamps and last-activity display clocks
cannot reset a prompt's five-minute watchdog; actual message/tool transitions can.
Supervisor's independent fresh-process evidence still controls suppression of a
review while useful managed work continues. These display fields never establish
finality, command ownership, changelist membership or Undo authority.


Supervisor stall-inspection inputs keep their signed native receipt as ownership
proof. A verified original GUI user root can additionally supply the same private
reply-to and file-report instructions as its original prompt. That context does
not replace signature/dispatch verification. The existing association resolver
routes replies and delegated follow-ups back to that root even after B/C inputs;
inspection acknowledgement remains scoped to the exact queued alert input.

## Interleaved execution and checkpoint replay

A successful session end routed to a background notification may trigger a
foreground history check. Only a terminal record for the current prompt after
its delivered appends can settle it. The notification cannot supply the answer
or trigger the empty-answer fallback. Completed rounds suppress duplicate cards
only for their own time interval when a newer child start is available.

Reported checkpoints stage literal paths in the private index. Stale deletion
receipts cannot remove workspace files. Undo and Restore resolve the same ordered
set of checkpoints when an append rebinds an existing root. Restore checks the
selected prompt's pending and unavailable state even for reported checkpoints.
Tree lookup must succeed before interpreting any absent path as a deletion.
