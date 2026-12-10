# Asynchronous prompt ownership and recovery

A session may admit another prompt after an early assistant final. The foreground
turn stays sealed; its background result is a projection addressed by the exact
`(sessionId, rootUserMessageId, anchorAssistantMessageId)` tuple. A visible bubble,
latest prompt, elapsed time, or response wording never establishes ownership.

## Authorities and boundaries

| Fact | Sole authority | Consumers |
| --- | --- | --- |
| Native input and invocation ancestry | Native records with confirmed returned child IDs | Live event routing, history projection, background reader |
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
