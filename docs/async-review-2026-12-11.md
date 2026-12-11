# Async implementation review, 2026-12-11

The canonical owners remain the native association resolver, background reader,
atomic snapshot/changelist stores and Git undo engine. This review adds no semantic
matching and no second history writer.

| Scenario | Required outcome / regression evidence |
| --- | --- |
| Ordinary synchronous reply | Native final and composer lifecycle remain unchanged; existing client integration suites |
| Main final with active children | Original bubble projects child progress; newer prompts remain independent |
| Child report and final main summary | Publish to the original root; no borrowing the visible prompt |
| Delivered reports ignored by idle main | End waiting with explicit missing-summary notice and expandable child evidence |
| Child failure or cancellation | Preserve actual outcome in evidence; no fabricated successful summary |
| Active descendants / queued inputs / unavailable inbox | Do not manufacture terminal proof |
| Dependent progress prompts | Close with the original task's resolved outcome or missing-summary notice |
| Foreground and background append | Record root before admission; recheck eligibility; no automatic resend after uncertain admission |
| Append racing an old completion | Admission revision rejects the stale read and delayed snapshot publication |
| Cancelled append receipts on reload | Do not keep absent inputs queued |
| Crossed tasks and hidden reviews | Original task IDs select eligible continuations; internal review inputs stay out of visible history |
| Historical review suffix | Recover original native input proof before routing the suffix |
| Hidden / reverted snapshot roots | Reject publication and automatic status review; preserve Undo visibility |
| Same-root uncertain children | Union every execution range; never discard an earlier overlap fence |
| New alias with old blocked files | Preserve the union of rollback exclusions |
| Missing summary with same anchor | Round-version settlement receipt cannot reuse an earlier empty file list |
| Slow / failed file settlement | Preserve file preview and retry independently; do not block prompt admission |
| Out-of-order / shared Git files | Existing real Git tests verify selective Undo/Restore and preserve user index |
| No progress for five minutes | Local watchdog requests at most two read-only model checks per original task |
| Healthy process / user interaction / queued review | Skip extra model checks |
| Reload / duplicate review | Two deterministic operation IDs and native receipts prevent extra checks |

Focused tests first reproduced missing-summary waiting, append admission races and
uncertain-range replacement. The fixes are covered by reader, monitor, snapshot,
projection, native admission and actual Git regressions. Isolated live Luna testing
observed three provider responses (initial reply plus two reviews), retained the
same root, hid both control inputs and rejected a third review. Five-minute timing
and single-flight behavior use a controlled local clock.

Unknown ownership remains unknown. Unavailable server proof cannot safely authorize
Undo or a success claim. A provider blocked inside a call may not process a steered
status check until it reaches a native boundary; the watchdog does not kill it.
Native Goal control commands retain their original protocol; unmarked historical
inputs are not automatically given invented routing metadata. Visual behavior in
a real VS Code window remains a user acceptance check in addition to automated
DOM/projection and build tests.

Final automated validation: 305 suites / 2,508 tests passed, including real Git
selective Undo/Restore. Compile, Webview boundary/size checks and deterministic
production-bundle checks passed. Version remains 6.3.0.


UI follow-up: source encoding is validated as strict UTF-8. Sidebar template glyphs
use HTML entities and regex Unicode escapes to avoid Windows code-page conversion.
Terminal child reports remove only their own native subagent wrapper, use a neutral
Finished badge and expandable Markdown body with normal typography. Canonical
reports and completion state are unchanged. The renderer gzip ceiling is 29 KiB
for the additional evidence layout; the raw ceiling remains 85 KiB.
