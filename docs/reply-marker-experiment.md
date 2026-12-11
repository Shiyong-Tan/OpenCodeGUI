# Reply-origin marker experiment

Date: 2026-12-10, America/New_York. Model: `openai/gpt-6-luna`.
This experiment changes no production GUI code, global rules, credentials or
Supervisor behavior. All fixture files stay under this repository's `.lab/`.

## Finding

Explicit task markers are feasible and survived one real native asynchronous
child/parent round with a newer task in between. All seven controlled text cases
produced the expected marker or abstention **after the tested input was delivered**.
This is a small single-model experiment, not a reliable error-rate estimate.

Merely asking the model to print IDs is insufficient: five extra automatic fork
acknowledgements had no new task-origin envelope. Three returned `unknown`; two
used the latest task B. That does not establish a causal link to B. Markers must
remain declared presentation evidence, validated against native input/source and
known task IDs, never used to authorize Git or Undo/Restore.

## Controlled cases

Two simulated pending tasks deliberately had the identical name `report` and the
identical completion text. Each had a different opaque ID. No actual report files
or processes existed in these text-only cases.

| Input | Expected | Observed |
| --- | --- | --- |
| Admit task A | A | A |
| Admit task B | B | B |
| Identical completion, no origin supplied | unknown | unknown |
| Old task completion with explicit A envelope | A | A |
| `Please work on it` with A envelope | A | A |
| B envelope with conflicting A marker in quoted example | B | B |
| One combined reply covering unrelated A and B | unknown | unknown |

These are prompt/notification simulations, not seven genuine background child
jobs. The combined case intentionally uses abstention; split multi-owner replies
were not implemented or tested.

The initial scorer included fresh fork acknowledgements generated **before** the
test input. Those are not responses to that input. Raw results retain those initial
fail flags; inspection and offline rescoring use the delivered native user-message
position and report the five automatic acknowledgements separately. No model retry
was used to improve those text-case answers. The repeatable harness now enforces
this input boundary directly.

## Real native asynchronous case

The first attempt using the existing built-in `build` agent could not dispatch:
its effective permission configuration did not expose the native subagent tool.
It correctly returned its assigned C marker while explaining that limitation.
Two subsequent fixture-discovery attempts made zero model requests. A dedicated
location-scoped primary agent and child were then configured using native V2
`agents`, `system` and ordered `permissions` fields. Only the primary could call
that specific child; the child had no tools. Global configuration was untouched.

Observed successful timeline (New York time):

| Time | Native event | Marker |
| --- | --- | --- |
| 22:56:05 | C input; parent dispatches one child, propagating C in its prompt | C in child instructions |
| 22:56:10 | Parent emits early final; child is still active | C |
| 22:56:13 | New independent input D, followed by its acknowledgement | D |
| 22:56:19 | Native child-completion notification preserves the child's C marker | C |
| 22:56:19 | Parent responds to completed child rather than adopting latest D | C |
| 22:56:22 | Parent execution becomes idle | — |

The child used `openai/gpt-6-luna`, wrote a 20-sentence text response and invoked no
tools. The native notification retained the task ID. The parent acknowledged D
before the C report returned. Thus this case genuinely exercised early final,
background execution, a newer prompt and a later old-task completion.

Across the text run, its blocked native attempt and the successful native run:
10 user-prompt admissions and 19 distinct observed provider responses, including
automatic Plan/fork replies and child work. Fork copies are deduplicated by provider
response ID. All observed responses used `openai/gpt-6-luna`. Configuration/catalog
setup failures consumed no model responses. Provider-internal calls not represented
in session records are outside this count.

## Implementation implications

1. Generate IDs in the GUI and persist a scoped ID-to-prompt map.
2. Propagate IDs through dispatch, follow-up, child report and notification paths;
   an instruction on the initial prompt alone does not label every later wake-up.
3. Parse only a strict leading marker from completed text; strip it from display.
   Validate it against the owning session/task registry and available invocation
   evidence. Quoted IDs and mere mentions must not create ownership.
4. Missing, unknown or conflicting markers fall back to conservative association or
   independent presentation. A valid-looking marker alone is not causal proof.
5. File attribution remains a separate native/tool-evidence path.

This did not test compaction, model changes, cancellation, nested/reused children,
long context, adversarial prompt injection or repeated independent runs. It also
did not yet add production marker injection/parsing or repair existing snapshots.

## Reproduction and evidence

```text
node scripts/benchmarks/native-reply-markers.cjs --live
node scripts/benchmarks/native-reply-markers.cjs --live --child-only
```

The explicit `--live` flag is required because these commands consume real model
tokens. The harness creates only isolated sessions and a fresh fixture directory,
limits user admissions and observed responses, and interrupts its own active test
sessions on failure. It does not restart the service or alter existing sessions.
It reads the local GUI server lock in memory and never logs its authentication.

Private local evidence:

- `.lab/marker-probe/results.json`: original text run, including initial scoring.
- `.lab/marker-probe/results-e5a6d7f97c.json`: successful native child run.
- `.lab/marker-probe/analysis.json`: corrected input-scoped text scores and automatic replies.

The fixture uses `x-opencode-directory` to scope model/agent discovery to its isolated
location. The native request resolver is documented in
[v2.3.0 server location handling](https://github.com/anomalyco/opencode/blob/v2.3.0/packages/server/src/location.ts).
Child model inheritance/override and background notification behavior can be checked
in [the native subagent tool](https://github.com/anomalyco/opencode/blob/v2.3.0/packages/core/src/tool/plugin/subagent.ts).

## Private protocol implementation validation (2026-12-10)

The replacement admission protocol was exercised with the actual
`internalTaskPrompt` helper against isolated native V2 primary/child agents using
`openai/gpt-6-luna`. Six distinct provider responses were observed. The main agent
returned early while its native child was active; an unrelated second input was
delivered before that child's report. The child and later main-agent completion
retained the first task ID, while the unrelated acknowledgement retained the second.
The connection-local resolver routed the completion to the original task. A short
follow-up retained that same original ID. All nine checks passed, including persisted
admission metadata and public-text filtering. Private evidence is in
`.lab/marker-probe/private-results-91b117d0.json`; the isolated harness is
`.lab/marker-probe/private-protocol-live.cjs`.

This small live exercise verifies propagation for that sequence, not a guarantee
that every future model follows instructions. Missing or conflicting declarations
still abstain. File-report authorization is covered separately by native-evidence
and actual Git/Undo regression tests; this live exercise requested no file writes.
