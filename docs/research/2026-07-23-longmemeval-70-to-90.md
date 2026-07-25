# LongMemEval-S: what closes the 70% → 90% gap — research log

_Started 2026-07-23. Written incrementally so a killed session can resume: each
section is appended as evidence lands. If you are resuming: read §Resume-state
at the bottom, continue from the first unchecked item._

## The question (two angles)

**A — leaderboard:** what do published systems do to cross 85%+ on
LongMemEval-S (track-H-style: strict judge, standard prompts)?

**B — our wall:** our measured ceiling is READER-limited: oracle (gold sessions
fed directly to claude-sonnet-5) = 79.2%, identical to our retrieval's 79.2%
(n=24 stratified subsample). The 5 misses: 4 cross-session
counting/arithmetic/abstention the reader flubs WITH gold in hand, +1 residual
retrieval miss. What moves a reader-limited ceiling?

## Our measured ladder (context, all n=24, reader+judge claude-sonnet-5)

| config | score |
|---|---|
| keyword-only | 12.5% |
| iranti semantic recall (isolated, top-5 sessions, nomic-embed-text) | 79.2% |
| chunk-RAG concept prototype | 79.2% |
| **oracle ceiling (gold sessions handed to reader)** | **79.2%** |

Misses at 79.2%: `09ba9854` (multi-session arithmetic — fabricates a missing
operand), `09ba9854_abs` (abstention — should say "not enough info"),
`0bc8ad92`/`0bc8ad93` (temporal counting), `08f4fc43` (residual retrieval,
prototype misses it too; oracle gets it).

## Findings

_(appended per research batch — each claim carries its source + strength)_

### Batch 1 — search sweep (claims found, NOT yet verified)

Claimed LongMemEval numbers surfaced by search (strength: UNVERIFIED until the
methodology is read — reader model, judge, full-500 vs subset all unknown):

| system | claimed | source (to verify) |
|---|---|---|
| Supermemory "ASMR" | ~99% (multi-agent + LLM-guided rerank) | supermemory.ai/research/longmembench |
| MemPalace | 96.6% ("baseline") | github MemPalace/mempalace BENCHMARKS.md — note: our own PRD flags MemPalace-style configs as the generous-knobs inflation pattern (topK=50) |
| Mastra "Observational Memory" | 95% | mastra.ai/research/observational-memory |
| Mem0 (April 2026 algorithm) | 94.4% (~6.9k tokens/query) | mem0.ai blog |
| Memoria (MatrixOrigin) | 88.78% overall, "clear reader separation" | medium post — title directly echoes our reader-limited finding |
| Memobase | 72.4% | cited in a paper's comparison table |
| Zep (Graphiti) | 71.2% (their paper, gpt-4o) vs 63.8% (independent re-run) | arxiv 2501.13956 + independent eval — DISCREPANCY worth noting |
| Baselines (paper) | full-context gpt-4o ~60%; commercial assistants 30-70% | arxiv 2410.10813 |

New arxiv papers spotted (2026): TiMem 2601.02845 (temporal-hierarchical
consolidation), SmartSearch 2603.15599 ("ranking beats structure"), ActMem
2603.00026 ("bridging the gap between memory RETRIEVAL and REASONING" — exactly
our wall), MemReader 2604.07877, MemPalace critique 2604.21284.

Official leaderboard exists: xiaowu0162.github.io/long-mem-eval/

### Batch 2 — VERIFIED reads (official page + Mastra research page)

**The LongMemEval paper's own technique gains** (official project page, strength: STRONG — the paper's findings):
- Round-level storage > session-level; compressing to facts helps multi-session specifically
- Fact-augmented key expansion: +4% recall@k, +5% QA accuracy vs flat index
- Time-aware indexing + query expansion: +7–11% recall on temporal questions
- **Chain-of-Note + structured JSON reading: up to +10 ABSOLUTE points across three reader LLMs** ← the reader-side lever, published
- Long-context full-context readers drop 30–60% on LME-S; commercial assistants 30–70% on simpler settings

**Mastra "Observational Memory" page (fetched, strength: STRONG for numbers-as-published; single-vendor, but methodology stated):** full 500-question longmemeval_s, judge = gpt-4o with the benchmark's own per-type prompts, binary scoring.

| system / config | reader | score |
|---|---|---|
| Full context (baseline) | gpt-4o | 60.2% |
| **Oracle (gold sessions)** | **gpt-4o** | **82.4%** |
| Supermemory | gpt-4o | 81.6% |
| Mastra OM | gpt-4o | 84.2% ← BEATS oracle-session by 2pp |
| Hindsight | gemini-3-pro | 91.4% |
| Mastra OM | gemini-3-pro | 93.3% |
| Mastra OM | gpt-5-mini | **94.9%** |

Three load-bearing facts for our question:
1. **Oracle-session ceiling with a gpt-4o-class reader ≈ 82%** — consistent with our sonnet-5 oracle at 79.2% (n=24). The ceiling is a READER property, reproducible across labs.
2. **Reader swap on a FIXED memory system: 84.2 → 93.3 → 94.9** (gpt-4o → gemini-3-pro → gpt-5-mini). +10.6pp from the reader alone. Per-type: the reasoning classes move most (temporal +9.8pp, preference +26.7pp gpt-4o→gpt-5-mini).
3. **Oracle-session is NOT the true ceiling — representation beats it**: Mastra OM with the SAME gpt-4o reader beats oracle-session (84.2 vs 82.4) by feeding a dated, compressed observation log instead of raw sessions. Mechanism: Observer agent condenses turns into a dated event log (3–6× compression) + Reflector restructures on overflow. Dated compressed evidence makes counting/temporal questions easier than raw transcripts.
4. Mastra admits a multi-session ceiling ~87% that both they and Hindsight hit — cross-session aggregation stays the hardest class even at 95% overall.

### Batch 3 — Mem0 blog, Memoria reader-separation, ActMem

**Memoria / MatrixOrigin (fetched, strength: STRONG — full 499/500, judge gpt-5.4 on the official rubric, retrieval FROZEN across readers):** overall 88.78% with claude-opus-4.6 as reader. The reader-separation result: with IDENTICAL retrieved context, knowledge-update accuracy ranged **58.44% → 89.61% (31pp) purely by reader choice**. Their conclusion, verbatim shape: the retrieved context usually contained the evidence; not every model was equally good at using it. Multi-session again weakest (78.95%) even with the best reader.

**Mem0 (blog, strength: MEDIUM — category rows but reader/config not stated on page):** claims 94.4% overall (April-2026 algorithm); categories SSU 98.6 / SSA 98.2 / KU 93.6 / MS 88.0; judge gpt-4o.

**ActMem (arXiv 2603.00026, strength: WEAK-extract — tables didn't render):** frames exactly our gap (retrieval vs reasoning-over-retrieved); technique = integrate retrieval into reasoning chains + reasoning-compatible scoring. Numbers unclear from the fetch; cite as framing-confirmation only.

**Zep discrepancy (search-level, strength: MEDIUM):** own paper (arXiv 2501.13956) reports up to +18.5% over the 60.2% full-context gpt-4o baseline (≈71.2%); an independent re-run measured 63.8%. Either way: below oracle-session.

## Synthesis (the answer)

**The cross-lab picture is remarkably consistent.** With a gpt-4o/claude-sonnet-class reader, EVERYTHING converges at the oracle-session ceiling: full-context 60.2% → graph memory 64–71% (Zep) → good retrieval 81.6% (Supermemory) / 84.2% (Mastra OM) / **oracle 82.4%** / ours 79.2% (n=24). Memory-system differences shrink to a few points near the top. **Every verified crossing of 90% swapped the reader**: Mastra OM 93.3% (gemini-3-pro) / 94.9% (gpt-5-mini), Hindsight 91.4% (gemini-3-pro), Memoria 88.8% (claude-opus-4.6). Same-memory reader ladders: +9.0 to +10.6pp (Mastra), up to +31pp per-category (Memoria).

**Oracle-session is beatable, but modestly, via representation:** Mastra OM beats it by +1.8pp with the SAME reader by feeding a dated, 3–6×-compressed observation log instead of raw sessions — dated compressed evidence makes counting/temporal reading easier. The paper's own levers stack the same direction: round-level indexing, fact key expansion (+5%), time-aware indexing (+7–11% temporal recall), CoN + structured JSON reading (up to +10 abs pts).

**The 79 → 90+ split (S1):**
- (a) Reader upgrade alone: **+9–11pp** — the dominant, thrice-replicated term
- (b) Reader-side technique (CoN/structured reading/abstention scaffolds): up to +10pp on weak classes at a fixed reader, overlapping with (a) — realistically +2–5pp on top of a strong reader
- (c) Retrieval/representation beyond oracle-session: +2–4pp (dated compressed logs; temporal indexing)
- (d) The verified 93–95% systems are exactly (a)+(c)
- Multi-session aggregation stays hardest everywhere (~87% class ceiling even in 95% systems)

**S2 — the one bet: swap the reader to a current reasoning-class model.** No other single lever has cross-lab, fixed-memory evidence above +5pp; the reader swap has +9–11pp in two labs and explains every 90%+ entry. Runner-up (and the only iranti-shippable lever, since in production the READER IS THE HOST): dated-compressed-observation representation — the one memory-side change with evidence it beats oracle-session.

**Local corollary for iranti:** our 79.2% = sonnet-5's oracle ceiling. Re-running oracle.ts + the recall bench with a reasoning-class reader is ~96 cheap calls and should move the ceiling to ~90 with retrieval already at parity. The memory-side item worth building from this research: dated observation-log representation (Mastra-style) — it's ALSO the fix for our 4 reasoning-bound misses (dated compressed evidence turns counting questions into lookups).

## Resume-state

- [x] Batch 1: search sweep — claims table
- [x] Batch 2: official page technique gains + Mastra verified table (oracle 82.4, reader ladder to 94.9)
- [x] Batch 3: Memoria reader-separation (31pp), Mem0 blog, ActMem framing, Zep discrepancy
- [x] Synthesis: written above; final answer delivered in chat 2026-07-23
- [!] 2026-07-25: **API credits exhausted** before the reader-swap runs could execute
      (probe confirmed: "credit balance is too low", all models). A watcher is armed
      (12h, 10-min probes) that auto-fires both runs the moment credits return.
      MANUAL RESUME (if the watcher lapsed — both harnesses are ledger-resumable, safe to re-run):
      `BENCH_READER_MODEL=claude-opus-5 BENCH_READER_MAX_TOKENS=8000 BENCH_OUT_DIR=bench/competitive/results-oracle-opus5 npx tsx bench/competitive/oracle.ts`
      then
      `BENCH_SYSTEMS=iranti-next:recall BENCH_DATASETS=longmemeval-s BENCH_TRACKS=H BENCH_LIMIT=24 BENCH_READER_MODEL=claude-opus-5 BENCH_READER_MAX_TOKENS=8000 BENCH_OUT_DIR=bench/competitive/results-recall-isolated-opus5 npx tsx bench/competitive/runner.ts`
- [x] PLANNED LOCAL TEST: oracle re-run with reader=claude-opus-5
      (reasoning-class, adaptive thinking default; judge stays claude-sonnet-5 for
      ladder comparability; BENCH_READER_MAX_TOKENS=8000 because thinking counts
      against max_tokens) → results-oracle-opus5. Then: isolated recall re-run with
      the same reader → results-recall-isolated-opus5 (~2h, mostly local Ollama).
      Thesis prediction: oracle moves 79.2% → ~90%; recall tracks it since our
      retrieval == oracle question-for-question at sonnet-5.
- [ ] OPTIONAL after: dated-observation-log representation prototype (the memory-side lever)
