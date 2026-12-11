# Asynchronous prompt ownership and recovery

A session may admit another prompt after an early assistant final. The foreground
turn stays sealed; its background result is a projection addressed by the exact
`(sessionId, rootUserMessageId, anchorAssistantMessageId)` tuple. A visible bubble,
latest prompt or elapsed time never establishes ownership. Private task declarations
can resolve eligible presentation ancestry when native links are ambiguous, without
establishing native causality or file ownership. Semantic inference is removed.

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
uncertain. The background reader validates child ancestry and retains file claims
from other known prompts, so requesting one bubble cannot make a shared file
appear exclusively owned by that bubble.

See [staged association](staged-message-association.md) for cross-task notification
ambiguity, private task declarations, abstention and file-proof exclusions.

## Publication precedes settlement

The two independently retried paths are:

```text
native observation -> prompt/suffix proof -> atomic snapshot acceptance
                   -> Webview projection -> optional completion notice
                   -> durable settlement checkpoint

settlement checkpoint -> native file ownership proof -> read-only file card
                      -> quiet workspace + repository lock -> commit/map
                      -> atomic file-card update -> retire checkpoint
```

A settlement checkpoint is stored only after snapshot acceptance. It stores the
original tuple and reply ID, not a second copy of the response body. Reload may
resume file settlement without rediscovering or republishing the final response.
File proof is refreshed on every settlement attempt, including after reload, and checks the root, anchor and
reply against that same original root. Missing evidence defers file settlement;
it cannot borrow the current foreground prompt or make a published result pending.

Delivery workers serialize per session. Settlement workers serialize per scope;
Git operations additionally retain the existing workspace/repository serialization.
A slow file query or commit cannot hold the delivery mailbox for the next prompt.
Separate sessions can observe and publish concurrently. All ready replies in one
delivery pass publish before that pass starts settlement. Failure and retry state
is isolated by scope and stage; warnings are coalesced.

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
native publication still requires the existing durable ordering proof; contradictory
known order, hidden/reverted identities and foreign bindings remain rejected.
Task bookmarks reconcile from the accepted session receipt used by the bubble;
a separate completion notice cannot finalize a bookmark while that receipt is pending.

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
