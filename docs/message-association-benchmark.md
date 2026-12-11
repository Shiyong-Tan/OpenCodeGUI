# Offline message association experiment

Date: 2026-12-10, America/New_York. GUI behavior is unchanged.

## Finding

For candidate **topic ranking**, quantized multilingual E5-small with prior,
confirmed child reports performed best in this experiment: 20/22 labelled test
cases and 8/8 actual main-assistant test messages. This is not evidence that it
can recover causal prompt ownership reliably. Safe automatic attachment is not
ready: the development-calibrated abstention policy rejected nearly everything.

The initially proposed lexical/semantic mixture did not outperform E5 in this
sample. The tested BGE Cross-Encoder was slower and less accurate for this
dialogue-continuation formulation; that does not establish that all rerankers are
unsuitable.

## Data and evaluation boundary

- Six candidate task topics from one real session: viewer colouring, derivation
  PDF generation, interaction theory, pilot feasibility, PDF retrieval, font restyling.
- 49 cases: 17 real records and 32 authored stress cases. Development: 18 cases
  (6 real, 12 authored); test: 31 (11 real, 20 authored).
- Of the 31 test cases, 22 have an intended single topic and nine deliberately
  require abstention: generic acknowledgements, mixed topics or out-of-domain text.
- The 11 real test records include eight main-assistant messages and three child
  notifications. Notifications have stronger structural evidence in the actual
  product; they are additional text-ranking probes, not eight more assistant replies.
- Labels are manually inspected **topic-continuation annotations**, not missing
  native parent IDs recovered from the protocol. Authored cases have their
  author's intended topic; some failures demonstrate genuine semantic overlap.
- Initial candidate contexts include admitted prompts and curated summaries of
  prior discussion. The report ablation uses only earlier reports from children
  whose original dispatch is known. It never includes a target's own report or a
  later report. Authored cases simulate messages after these reports.
- No inferred reply is fed back into candidate context. The benchmark does not
  test an automatic context builder, chained inference or end-to-end GUI finality.
- The 14 native-tail cases restrict candidate IDs by input creation time. Three
  earlier snapshot anchors are development-only hard-negative probes against the
  full six-profile catalogue, including profiles admitted later; they are not a
  chronological replay. The experiment deliberately retains semantically similar
  older tasks as hard negatives; production must separately fence sealed tasks.
- Thresholds and mixture weights are not fitted to test labels. This is an
  exploratory split that has been inspected during development, not a fresh,
  independent deployment acceptance set. It contains only one conversation and
  cannot establish a universal accuracy rate.

Dataset SHA-256:
`7ca8ab6f977eaf24f596d1c9878e53da2ddf7b53d226c1f0f3f9ecf7d8a2d123`.

Private case text, complete results, model weights and Python environment remain
under `.lab/association-benchmark/`, excluded from Git and the VSIX. No conversation
text was sent to a remote model service. Only public packages/model assets were downloaded.

## Results

Top-1 below forces a choice on the 22 single-topic test cases. It excludes the nine
unassignable cases and must not be read as overall automatic-assignment accuracy.
The last columns instead evaluate a score-floor plus first/second-gap gate on all
31 test cases; its thresholds maximize accepted development cases subject to zero
observed development errors. Zero observed errors on a handful of accepted cases
is not a zero-risk guarantee.

| Method | Top-1 /22 | Real assistant top-1 /8 | Correct accepted /31 | Wrong accepted /31 |
| --- | ---: | ---: | ---: | ---: |
| BM25, prompt only | 11 | 4 | 6 | 2 |
| BM25, context | 16 | 7 | 14 | 7 |
| TF-IDF cosine, context | 17 | 7 | 4 | 0 |
| multilingual MiniLM, context | 17 | 6 | 7 | 1 |
| multilingual MiniLM, confirmed reports | 17 | 6 | 9 | 1 |
| 50% MiniLM + 50% BM25 | 18 | 7 | 13 | 3 |
| multilingual E5-small, prompt only | 14 | 6 | 6 | 0 |
| multilingual E5-small, context | 19 | 7 | 0 | 0 |
| **multilingual E5-small, confirmed reports** | **20** | **8** | **1** | **0** |
| BGE reranker, task as query | 10 | 4 | 0 | 0 |
| BGE reranker, message as query | 12 | 5 | 1 | 0 |

Mixture weights 0.3/0.5/0.7 were also compared for each embedding model; full local
results preserve every configuration, not just the displayed mixture.

The best ranker's remaining intended-topic errors were:

1. A theoretical statement about continuously weakening bubble disturbance ranked
   under the pilot rather than the preceding conceptual question.
2. A Chinese request saying the existing PDF link is not a font revision still
   ranked under font work. Both tasks concern the same file.

These are important failures: relevance is not causal ownership. A score-gap
threshold alone could not consistently distinguish short/mixed messages from valid
continuations in development data. For E5+reports the strict gate accepted just one
of 31 test messages, despite good forced-choice ranking. More permissive mixed
scoring accepted more messages but introduced false assignments.

## Runtime and model configuration

CPU-only ONNX Runtime, four intra-operation threads, one inter-operation thread.
Tokenization, mean pooling and L2 normalization follow the embedding model format;
E5 uses `query:`/`passage:` prefixes. Long text is split into 100-word chunks, with
128-token MiniLM and 512-token E5 limits. Token-heavy chunks can still truncate;
these are comparisons of these configurations, not optimized model ceilings.
Candidate similarity averages each message chunk's best context-chunk match.

| Model | Quantized weights | Observed cold load | Sequential short-message median |
| --- | ---: | ---: | ---: |
| multilingual MiniLM L12 | 118.3 MB | 0.62 s | 6.6 ms |
| multilingual E5-small | 118.3 MB | 0.63 s | 7.3 ms |
| BGE reranker base | 279.3 MB | 0.76 s | about 337–340 ms across six candidate profiles |

Embedding sequential timings cover eight short real main-assistant messages after
warmup, including query encoding; they exclude cold initialization and context
index construction. They are not long-report p95 figures. Reranker p95 was about
2.3 seconds per case; each orientation evaluated 975 pairs. Its candidate count
and chunk comparisons exceed a single embedding encoding, so costs are not
directly interchangeable.

All three model exports are pinned by repository revision in the download script.
Sources: [E5 model card](https://huggingface.co/intfloat/multilingual-e5-small),
[MiniLM ONNX export](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2),
[BGE reranker model card](https://huggingface.co/BAAI/bge-reranker-base).

## Reproduction

Use a repository-local environment and caches; do not install these dependencies
into the GUI extension or alter its package.json:

```powershell
$env:TEMP = Join-Path $PWD '.lab/association-benchmark/tmp'
$env:TMP = $env:TEMP
$env:PIP_CACHE_DIR = Join-Path $PWD '.lab/association-benchmark/pip-cache'
$env:PYTHONDONTWRITEBYTECODE = '1'
$env:TOKENIZERS_PARALLELISM = 'false'
New-Item -ItemType Directory -Force $env:TEMP | Out-Null
python -m venv .lab/association-benchmark/venv
.lab/association-benchmark/venv/Scripts/python.exe -m pip install -r scripts/benchmarks/message-association-requirements.txt
node scripts/benchmarks/download-association-models.cjs
.lab/association-benchmark/venv/Scripts/python.exe scripts/benchmarks/message-association.py --data .lab/association-benchmark/cases.json --models .lab/association-benchmark/models --output .lab/association-benchmark/results-final.json
```

The private local cases.json must be present; it is not distributed with the repo.
Each case declares its split, candidate IDs, intended topic or null, provenance
kind and strictly earlier confirmed-report evidence. A fresh external reproduction
requires a separately supplied labelled dataset, not arbitrary downloaded session data.

## Product recommendation

Keep E5+confirmed reports as the leading **candidate ranker**, with BM25 as an
explainable signal rather than a mandatory equal-weight mixture. Do not enable
automatic bubble reassignment based on this small study. Expand independently
labelled sessions and evaluate dialogue-act ambiguity, mixed results, eligibility,
streaming revisions, reload and error propagation before choosing a dispatch gate.

No relevance score may determine Git file ownership, Undo/Restore, or task
completion. Ranking cannot generate the missing main-agent pilot summary. The
current GUI association logic and installer are unchanged by this experiment.
