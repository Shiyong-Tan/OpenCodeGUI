# Private reply task metadata

`NativeMessageAssociations` remains the connection-local routing authority shared
by live routing, V2 history and background observation. Semantic matching, its
worker, model assets and runtime dependencies have been removed.

Ordinary V2 user admission attaches `metadata.ocUiTask` and a private
`<oc-ui-internal>` instruction block with the canonical session and root user ID.
Append carries the original root, rather than making a new task. The model is
instructed to prefix every reply with `<!-- oc-ui:reply-to=msg_... -->`, propagate
the context to delegated children/follow-ups, and optionally append a private
`oc-ui:files` JSON comment listing actual added/modified/deleted relative paths.
These are model declarations, not a server-authenticated causal identifier.

Native input ancestry and verified invocation receipts remain authoritative. When
notifications cross another task's tool frame or pending child, a declaration can
select only an already registered eligible root. A tool-only dispatch can carry
that same task context. Missing, conflicting, quoted or foreign IDs remain
unassigned; neither content similarity nor the latest prompt fills the gap.
Eligibility includes all earlier registered tasks in the same session, including
a task whose child has finished while other notifications are interleaved. The
current notification candidate set is not exhaustive. A valid declaration admits
its native tool frame; subsequent tool-only steps can retain that declared root
until a new input/notification or explicit unknown/conflicting declaration. This
retained provenance stays declared and cannot authorize file rollback.
An unassigned reply remains visible in native-order history with its unassigned
label. Existing snapshots are not bulk rewritten.

The raw native transcript retains protocol metadata for replay. Before any text
reaches UI projection, streaming deltas, history formatting, Markdown, copy or side
question context, the shared filter removes private blocks/comments. Streaming
holds incomplete reserved prefixes, so split JSON or IDs cannot flash on screen.
Ordinary comments remain ordinary content. Tool payload projection also filters
private metadata; internal tool ancestry caches retain their original data.

File reports are bounded and validated as relative workspace paths. Reports alone
cannot add files to a commit: a candidate must intersect actual native snapshot or
change-range evidence within the task's time window. Candidates may populate the
Changed files card once the prompt has actually completed. Workspace snapshot/diff
names never create a candidate on their own. Completed mutation-tool paths provide
independent evidence; report-only candidates remain unverified for automatic Undo. Unverified attribution remains
excluded from automatic Undo. Child reports preserve the original parent task ID;
reused or uncertain child inputs never become native ownership proof through a
model declaration. Native file ranges, repository locks and workspace settlement
remain the authorities for commits and restore.

Native Goal control commands are preserved. They are not rewritten as ordinary
prompts, and private instructions are not inserted into the 4,000-character Goal
objective. Existing native Goal ownership/control and privacy projection continue
to apply. The admission protocol described above covers ordinary V2 prompts and
append; it does not claim to replace missing Goal server ancestry.

Regression tests cover interleaving, foreign IDs, append receipts, stale bindings,
stream splits at every character, history projection, and reported-file safety.
The earlier semantic benchmarks are historical experiments only and are no longer
an extension build or runtime dependency. The earlier real native marker experiment
and its observed limitations are recorded in `reply-marker-experiment.md`.

The shared private reply metadata filter increases the rendering bundle raw budget
from 83 to 84 KiB; gzip stays at 28 KiB. It filters protocol blocks at streaming,
Markdown, copy and context boundaries without adding a model/runtime dependency.
