# Local staged message association

The user authorized local semantic inference for OpenCode 2 replies with missing
prompt ancestry. Native IDs remain unchanged. Topic similarity is a presentation
hypothesis, never recovered native causality.

`NativeMessageAssociations` is the connection-local authority consumed by V2
history, background observation and the live router. Scans serialize per session;
connection invalidation rejects stale work. Explicit append receipts alone join
user inputs. Child IDs and verified Supervisor receipts establish notification
ancestry. A notification crossing another task's tool frame or pending child makes
the next assistant ambiguous; retaining the previous frame is no longer proof.

For a completed ambiguous text record, compare every candidate's last confirmed
main-assistant message first, then its latest confirmed child report if needed,
then the stable task description. Short prompts include preceding confirmed
discussion. A missing source uses the candidate's task as a contrast. Each stage
compares all candidates before a score/gap decision; stages after a confident
decision are skipped. Inferred replies and reports from inferred child dispatches
never update trusted context.

The initial score floor 0.86 and leading gap 0.04 are **provisional heuristics**,
not calibrated probabilities or reliability guarantees. The benchmark did not
establish a universally reliable gate. Short, close, incomplete and over-budget
messages abstain. An unresolved native message remains in native-order history
with `association: unresolved`, an `Unassigned reply` label and no fabricated parent.
The history formatter retains this independent record instead of folding it into
the latest prompt or filtering it out. Placement may remain
unresolved during live background observation; no existing snapshot is rewritten
just because a guess differs. A missing main-agent final is not manufactured.

Quantized multilingual E5-small runs in a lazy worker using one CPU WASM thread.
There are no API model calls, API tokens or runtime downloads. Actual tokenization
limits chunks to 512 tokens including the prefix and special tokens, with overlap,
mean pooling and normalized vectors. Long text is chunked; exceeding the bounded
chunk budget abstains instead of truncating. Content/role hashes cache embeddings;
request bounds, worker deadlines and failure backoff bound work. Unknown scans
retry after 30 seconds or changed transcript contents.

The SSE router reads cached assistant ancestry, never embedding or transcript
queries per delta. Background reads/history reconciliation perform analysis.
Ordinary user admission does not wait for this worker or Git settlement. Debug
output records changed IDs, stage and scores without message text.

Similarity alone cannot complete an execution. Existing child, queued-append and
native completion checks remain. Inferred message IDs are excluded from file
proof; their child invocations are ambiguous file evidence. Git, change lists and
Undo/Restore retain native-range safety rules. Independent Undo can remain
unavailable even when text has an inferred presentation owner.

`vscode:prepublish` prepares assets inside this repository. The export is pinned
to `Xenova/multilingual-e5-small` revision
`761b726dd34fb83930e26aab4e9ac3899aa1fa78` with SHA-256 checks and staged downloads.
The VSIX bundles tokenizer, quantized model and minimal CPU runtime. Large unrelated
runtime distributions are excluded. The model license is MIT; model and runtime
notices accompany bundled assets.

After the focused Jest suites and normal build gates, run the actual local worker:

```text
node scripts/benchmarks/replay-message-association.cjs
node scripts/benchmarks/replay-message-association.cjs .lab/path/to/native-capture.json
```

The first checks topic ranking, chunking and normalization; the second reports IDs,
scores and abstentions for a private capture. Tests inject deterministic vectors to
verify policy separately from model quality. Actual capture labels remain manually
inspected topic interpretations, not native causal ground truth.
