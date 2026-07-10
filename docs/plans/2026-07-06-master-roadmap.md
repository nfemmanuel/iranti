# iranti — Master Roadmap & State of the Build

_Compiled 2026-07-06 (overnight) by the main agent, reconciling the two agents' findings (TPM: consolidation + phases + branches + tiers; Architect: gap inventory — §5) against the actual repo. **Single source of truth.**_

**Honesty rule (applies to every line):** a status word matches reality on the ladder DESIGNED → BUILT → WIRED → TESTED → MEASURED. A number belongs only to the exact system + conditions that produced it. "Done" = a written, measurable acceptance criterion met with evidence.

---

## 0. TL;DR — where iranti actually is

- **What genuinely works today (shipped + tested):** the **FREE tier** — embedded PGlite store (zero server), deterministic heuristic extraction, conflict detection, source-reliability scoring, project scoping/combine/exclude, rules & aliases + their correctability, correction supersession, and the graph substrate. This is *most of the engine* and it is real. Verified now: `pnpm typecheck` clean, `pnpm lint` clean, ~558/561 tests passing (3 known parallel-fork flakes).

- **The competitive bet — semantic recall ("chunk-RAG", = "Phase 3, take two"):** BUILT + WIRED + MEASURED. Two fixes landed and are measured: floor removed (16.7% → 45.8%, +29pp) and the query router decoupled from chunk retrieval (45.8% → **58.3%**, +12.5pp), n=24. The **oracle ceiling** (perfect retrieval) is **79.2%**, so the remaining gap from 58.3% now splits ~50/50: **~21pp retrieval-bound** (winnable — lift iranti's recall to the prototype's quality, which already sits at the ceiling) and **~21pp reasoning-bound** (multi-session counting/abstention — needs aggregation, not retrieval). The bet is *partly* delivered with the path measured end-to-end, not hypothesized. See §4.

- **The "6 phases":** recovered — they were never lost, they **fragmented across 4 naming waves**. Full mapping in §1.

- **Biggest structural risk:** **`main` is stale.** Its HEAD is a docs-only commit that is *missing the entire `src/embed/` tree*. A clone / CI / publish off `main` today ships **none** of the semantic work — it's ~41 commits behind the real trunk. Promoting the true trunk is the #1 hygiene action (§6).

- **Branches:** ~30, no clean model. 12 are safe to delete now; a Prisma-era graveyard to archive; 1 orphan (`feat/staff-event-emitter-injection`) needs your decision.

---

## 1. The 6 phases, restored

### The original spine (`docs/rough-notes/iranti-core-prd.md` §12) — 8 phases, archetype-named

| # | Name | Scope |
|---|---|---|
| 0 | Foundation | Schema, GraphBackend interface, types |
| 1 | The Library | CRUD, archive, entity registry |
| 2 | The Librarian + graph | Write path, conflict detection, graph |
| 3 | The Attendant | Retrieval, handshake, write routing |
| 4 | The Archivist | Decay, escalation, `iranti resolve` |
| 5 | MCP integration + host testing | Tool surface, host profiles |
| 6 | CLI + SDK | Bind, query, diagnostics, TS/Python |
| 7 | Observability | Ledger, metrics, telemetry |

**"The 6 you remember"** = the core build sequence **Phases 1–6** (Library → CLI/SDK), with Phase 0 as the bookend foundation and Phase 7 as the tail. The spine is intact.

### Where they went — 4 fragmentation waves (this is the "too many things to track")

1. **Executed spine (subdivided):** Phase 1 → `1, 1.1, 1.2`; Phase 2 → `2a, 2b, 2.5`; Phase 5 was *pulled forward* to become the early MCP server. (`docs/backlog.md` already has a "Phase numbering — reconciled" table for this wave.)
2. **Hardening tracks (`AX-`, `OD-`):** AX-1 key-normalization, AX-2 cache, OD-4 media — shipped, but under their own prefixes with no phase number.
3. **Layer-0 redo (`layer-0a…0i`):** a *second, embedded-first foundation* (PGlite, project scoping, dogfood hardening) — a legitimate pivot the original server-Postgres spine had no slot for, so it grew its own `0a…0i` numbering.
4. **Retrieval retrofit (`CORE-16`, `CORE-17`):** explicitly "Phase 3 completion" — Phase 3 shipped, was found insufficient on recall, and its fix work took a `CORE-N` number (shared with the backlog's CORE-1…34), which is why "CORE-17" *looks* like a huge late number but is really "Phase 3, take two."

**Plus cross-cutting, unscheduled:** `SW-1` (single-writer), `BENCH-1` (competitive harness — the thing producing our numbers), `extraction-measurement` (protocol), `AX-7/9/10`, `OD-6` (plan-only by your call).

_Full workstream → phase mapping table lives in the TPM investigation record (iranti memory, entity `project/iranti`); condensed status is §2 below._

---

## 2. Consolidated status (honest ladder)

| Workstream | Rung | Note |
|---|---|---|
| Phase 0/1 — Foundation + Library (CRUD/archive/registry) | **MEASURED** | shipped, green |
| Phase 1/1.1/1.2 — MCP server, 9-tool surface, window suppression | **MEASURED** | shipped |
| Phase 2a/2b — graph, write-safety, Librarian, conflict detection, extraction | **MEASURED** | shipped (158/158 + 21/21 at ship) |
| Phase 2.5 — HTTP transport + telemetry | **MEASURED** | shipped — **but the 6 SQL health views named in the PRD were never `CREATE VIEW`'d** (data captured, views buildable-not-built) |
| Phase 3 — two-pass retrieval, graph-hop, payload contract | **MEASURED** | shipped |
| AX-1 / AX-2 / OD-4 — key-norm, cache, media | **MEASURED** | shipped |
| Layer 0/0a — PGlite zero-infra + project scoping | **MEASURED** | shipped; 1 acceptance box open (`iranti init` one-command bin — deferred to build/publish, disclosed) |
| Layer 0b–0f — harness, entity-resolution, rules, checkpoints, no-answer honesty | **MEASURED** | shipped |
| Layer 0g — selective v0→next migration | **DESIGNED** | PRD "proposed", no code |
| Layer 0h / 0i — rule/alias correctability, correction supersession | **TESTED** | implemented on `feat/dogfood-remediation-1`, **pending merge** (not overclaimed) |
| CORE-16 — semantic/embedding tier (OllamaEmbedder, nomic) | **MEASURED** | shipped; 1 disclosed unmet box (paraphrase-probe corpus gap) |
| **CORE-17 — retrieval-first / chunk recall** | **WIRED + MEASURED** | **58.3%; oracle ceiling 79.2%. See §4.** Two fixes landed; remaining gap diagnosed 50/50 retrieval/reasoning. |
| SW-1 — single-writer lockfile | **MEASURED (Part A)** / DESIGNED (Part B) | Part A shipped; daemon design paper-only |
| BENCH-1 — competitive harness | **WIRED** | operating (produces our numbers); its own PRD checkboxes lag its use |
| AX-7 / AX-9 / AX-10 — gates + extraction honesty | **MEASURED** | shipped / pending-merge, honestly labeled |
| extraction-measurement (R1/R2 runs) | **BUILT** | prerequisites only — **the actual measurement runs have not been executed** |
| Phase 4 — Memory Lifecycle / decay | **DESIGNED** | columns exist, no logic |
| Phase 5 — Multi-user SaaS | **not started** | |
| Phase 6 — CLI + SDK | **not started** | |
| Phase 7 — Observability | **not started** | |

**Documentation-honesty gaps to close (not code bugs, but they *will* mislead if left):**
1. CORE-17's full ladder (16.7% → 45.8% → 58.3%, oracle ceiling 79.2%) is now committed as evidence (result ledgers in `bench/competitive/results-*`) and stated here; the PRD should absorb it too.
2. Phase 2.5 "shipped" glosses the un-built health views; BENCH-1's PRD checkboxes lag reality.
3. The register also *under*-sells reality — several items are **more** built than it says (CORE-16 slot-fill live, CORE-18 aliases, AX-7 gate, AX-9 merged; see §5 "Register corrections"). Net: the engine is further along than the paperwork — the honest gaps are the recall **number** and the **missing** subsystems, not plumbing.

---

## 3. The three tiers (free / local-LLM / frontier-LLM)

Grounded in **OD-1** (hybrid extraction floor: deterministic fast-path + LLM) and **OD-2** (tiered: local-Ollama default, opt-in frontier escalation).

| Tier | What it is | Reality today |
|---|---|---|
| **FREE** — $0, fully private, no signup, no external calls | PGlite store, heuristic extraction, conflict detection, project scoping, rules/aliases, correction supersession, graph, single-writer safety | **Real, shipped, load-bearing.** This is most of what works. |
| **LOCAL-LLM** — free + private, needs local Ollama | `LocalLlmExtractor` (degrades to heuristic on failure) + CORE-16 embeddings + CORE-17 chunk recall | Extraction real & shipped. **The flagship *retrieval* upgrade (CORE-17) is wired but underperforming its bar** — this tier's headline feature doesn't yet deliver. |
| **FRONTIER-LLM** — opt-in, paid, cloud | today only exists as **measurement infrastructure** (the sonnet reader/judge in BENCH-1; the frontier leg of extraction-measurement, not yet run) | **Not a product capability yet.** A user-facing frontier escalation tier is future work (AX-8 + Phase 5), correctly deferred per OD-2/OD-3 — deferred, not silently missing. |

---

## 4. CORE-17 — the headline, in full honesty

**What it is:** the semantic recall layer (store raw conversation chunks, embed them, retrieve by meaning) — iranti's core competitive differentiator, and the thing "running out of time" is really about.

**The number:** iranti's own recall, measured on the same exam as the reference prototype:

| System | LongMemEval-S / H | What |
|---|---|---|
| **oracle ceiling (perfect retrieval)** | **79.2%** (19/24) | upper bound if *finding* were perfect — isolates the reasoning limit |
| chunk-RAG concept prototype | 79.2% (19/24) | strong retriever — already sits at the ceiling |
| **iranti recall — router + floor fix (current)** | **58.3%** (14/24) | **+12.5pp from the router lever, on top of the floor fix** |
| iranti recall — floor removed only | 45.8% (11/24) | the floor was strangling recall (+29pp over floored) |
| iranti recall — committed (floor 0.6) | 16.7% (4/24) | the floored baseline the fix replaced |
| iranti keyword-only baseline | 12.5% (3/24) | the floor CORE-17 exists to beat |

**Root cause #1 — the floor (confirmed by code):** iranti applied a hard 0.6 cosine **similarity floor** — below it, it returned *nothing* and abstained. On long conversation chunks, real matches cluster ~0.5–0.65, so the gate silently discarded correct hits before the reader saw them. Made it configurable (`IRANTI_CHUNK_FLOOR`, default 0.6 unchanged); the bench sets it to 0. **16.7% → 45.8% (+29pp).**

**Root cause #2 — the router (confirmed by code):** chunk retrieval was gated behind the OPEN/STRUCTURED classifier — any query that hit an ambient recency fact flipped to STRUCTURED and suppressed chunks entirely. Decoupled it: chunks now surface on every message+embedder query (queryClass still governs only the abstain signal). 17/17 chunk tests green, typecheck clean. **45.8% → 58.3% (+12.5pp).**

**The remaining gap — now DIAGNOSED, not guessed (oracle ceiling, §4a):** feeding the reader the gold sessions (perfect retrieval) scores **79.2%**. So the gap from 58.3% splits almost exactly in half:
- **~21pp retrieval-bound** — 5 questions wrong *only* because iranti didn't surface the right session; perfect retrieval rescues all 5 (`031748ae`, `08f4fc43`, `1568498a`, `2a1811e2`, `2c63a862`). **Winnable** by lifting iranti's own recall to the prototype's retrieval quality (the prototype already hits the ceiling). This is the live lever.
- **~21pp reasoning-bound** — 5 questions wrong *even with the gold sessions in hand* (`00ca467f`, `09ba9854`, `09ba9854_abs`, `0bc8ad92`, `0bc8ad93`): multi-session counting/arithmetic + one abstention-discipline miss. Better retrieval **cannot** touch these — they need aggregation hooks (G5), and the ceiling is the shared reader's limit, not iranti-specific.

Zero regressions between the router-fix and oracle runs.

**Honest status:** CORE-17 is **WIRED + MEASURED at 58.3%**, with the ceiling now bounded at **79.2%** and the remaining gap decomposed 50/50 (retrieval vs reasoning). The floor + router fixes are real, measured gains (not spin). The retrieval half is a demonstrated, bounded, closable target; the reasoning half is a separate class of work. **NOT done — but the path is now measured end-to-end, not hypothesized.**

---

## 5. Everything still to build, ranked _(minus UI + setup journey)_

_From the System Architect's code-verified gap inventory (`a5ae995…`) — every rung claimed only where seen in `src/`. Full file-level detail in iranti (`gap_audit_2026_07_05_*`). Tier = free / local-LLM / frontier-LLM; effort = S/M/L._

### Tier 0 — the ship-blocker (nothing else matters until it moves)
- **G0 · CORE-17 recall parity — 58.3% → retrieval ceiling (~79%).** The whole competitive thesis. Two fixes landed (floor 16.7%→45.8%, router 45.8%→58.3%, §4); the oracle ceiling (79.2%) proves the remaining gap is ~21pp retrieval-bound + ~21pp reasoning-bound. Plumbing complete; this is calibration, not new architecture. Levers: (a) ✅ floor recalibrated (+29pp); (b) ✅ router decoupled (+12.5pp); (c) **the live one — lift iranti's retrieval to the prototype's quality** (case-by-case retrieved-context diff on the 5 rescued questions → mechanism delta → port); (d) aggregation/recency hooks for the reasoning half (G5 slice) — separate, later. **Tier FREE · effort M.**

### Tier 1 — essential to a credible v1
- **G1 · Phase 4 — Memory Lifecycle. Entirely absent.** Decay (Ebbinghaus), archivist daemon, Hebbian **edge** reinforcement, `iranti resolve` CLI. Today only the columns exist (populated on read); nothing consumes the escalation feed. The "learns what to keep vs let fade" half of the pitch. **Tier FREE** (+ optional local-LLM archivist pass) · **effort L.**
- **G2 · Precision hardening — AX-4 grounding gate + AX-3 schema-decoding + AX-6 CI corpus gate.** Local extraction is ~50% raw precision; without a grounding gate (every stored LLM fact must quote a verbatim source span) it stores hallucinations — the exact never-invent violation the architecture exists to prevent. **Tier LOCAL-LLM** (AX-3/4) + **FREE** (AX-6) · **effort S/M/S.**
- **G3 · Deterministic test suite.** Full run is 557–559/561 with a *changing* failure set (PGlite pool contention under Vitest parallelism). This makes CORE-17's "no regression / byte-identical-when-off" acceptance **unprovable**. **Tier FREE · effort S–M.** _(A fix task is already spun off.)_
- **G4 · Merge debt — 49 commits unmerged off `main` (verified).** Everything Phase-2.5-onward lives on the branch line; `main` is the stale merge-base missing `src/embed/`. Do after G3 (validating a 49-commit integration against a flaky suite is the real cost). **Tier FREE · effort M.**

### Tier 2 — high-value, not ship-blocking
- **G5 · CORE-17 accuracy ladder v2** — RRF fusion (semantic+lexical+exact) + aggregation hooks (count/duration via the fact layer) were scoped into v1 but aren't wired; rerank (local bge) + HyDE are v2. These reclaim the count / duration / disambiguation question classes that pure retrieval structurally cannot answer. **FREE → LOCAL-LLM · S–M each.**
- **G6 · AX-8 cloud-escalation tier** (the opt-in frontier tier; extraction transport is half-built, the *gating* is missing) + AX-5 exact-first-as-rank-1 (mostly satisfied by the router). **Tier FRONTIER-LLM · effort M.** Gated on G0/G2 producing the hard-case miss data that justifies the spend — don't build ahead of the data.
- **G7 · CORE-19 surface-aware retrieval** (scope reads by host; enum exists, no read filter). **FREE · S.**
- **G8 · CORE-32 blocking protocol enforcement** (`IRANTI_ENFORCE`; needs a spec; must run through the durable-slot gate to avoid a v0 injection-echo loop). **FREE · M.**

### Tier 3 — deferred / future (correctly parked)
SW-1 daemon (lockfile already built) · chunk decay/pruning (pair with G1) · pgvector-at-scale (Postgres+HNSW past the 500-cap) · OD-6 assumptions profile · OD-4 cloud media + audio transcription · Phase 5 multi-user SaaS · Phase 6 CLI/SDK · Phase 7 observability · manual-edit change-graph · spec-status hygiene.

### Register corrections — the engine is *more* built than the docs say
The architect verified several items the register undersells (apply to §2): **CORE-16** semantic slot-fill is **WIRED + live** (not "deferred"); **CORE-18** entity aliases **BUILT**; **AX-7** volatility gate **BUILT**; **AX-9** extraction-honesty **merged into `v1-wave1`**; frontier extraction **transport** is partially built (only the escalation *gating* is absent). Takeaway: the gaps that matter are the recall **number** (G0) and the **missing subsystems** (Phase 4, precision gates) — **not** missing plumbing.

### Ranked shortlist (what actually moves the product)
**G0** (recall parity) → **G1** (lifecycle) → **G2** (precision gates) → **G3** (green suite) → **G4** (merge to main) → **G5/G6** (ladder + cloud, gated on G0/G2 data). Essential-to-ship = G0–G4 + the abstention/aggregation slices of G5. Everything else is nice-to-have or correctly deferred.

---

## 6. Branch strategy + cleanup

**Verified topology** (fresh `git rev-list` counts):

- **`main` is stale and dangerous to release from** — HEAD is a docs-only commit *missing `src/embed/` entirely* (`git cat-file -e main:src/embed/index.ts` fails); ~41 commits / ~90 files behind the real active trunk. **Promoting the true trunk is the single highest-leverage action** — higher than any cleanup.
- **12 branches with 0 unique commits** (already-absorbed scratch pointers): `feat/layer0a-pglite, feat/layer0b-harness, feat/project-scoping, feat/entity-resolution, feat/rules-enforcement, feat/checkpoints, fix/rule1-short-tokens, fix/rule2-teardown-hang, feat/layer0f-no-answer, dogfood/report-1, feat/dogfood-remediation-1, feat/v1-wave1, claude/*` → **safe to delete now, zero loss.**
- **Prisma-era graveyard** (no common ancestor with main): `legacy/prisma-0.4.x`, `release_v0_2_43`, `release_v0_2_44_bundle`, `feature_instance_dependencies` → **tag-archive, do not merge.**
- **`feat/staff-event-emitter-injection`** (111 unique commits, on the Prisma root) → **the one genuine orphan; needs your port-or-abandon call.**
- **`claude/scan-projects-claude-setup`** (94 unique commits, root unclear) → inspect before disposal.

**Proposed clean model:**
- **`main`** = production trunk (first: promote it to the real tip once CORE-17's status is honestly reflected).
- **`staging`** (new, formalize what `feat/v1-wave1` already is) = always-green integration line every feature stacks onto.
- **`feature/<name>`** = short-lived, PRD-first, forked from `staging`, deleted on ship (already the de-facto discipline — every feature branch shows 0 divergence).
- **`release/vX.Y.Z`** = cut from `staging` at a real release boundary.
- **No separate "testing" branch** — CI-on-every-PR (the existing `typecheck && lint && bench && vitest` gauntlet) already gates merges.

**Migration order:** (1) delete the 12 zero-diff branches; (2) tag-archive the Prisma graveyard; (3) your call on `staff-event-emitter`; (4) inspect `scan-projects`; (5) **promote trunk — gated on CORE-17 honesty** (merge the good S1–S3 wiring; do *not* carry a "shipped CORE-17" claim while its bar is failing).

---

## 7. Next actions (sequenced)

1. **CORE-17 next levers** — now at **58.3%** (floor + router fixes); oracle ceiling **79.2%**. The live lever is the **~21pp retrieval-bound half**: lift iranti's own recall to the prototype's retrieval quality (case-by-case retrieved-context diff vs `chunk-rag` on the 5 rescued questions → find the mechanism delta → port + re-measure). The ~21pp reasoning half (aggregation/counting/abstention) is separate, later work. _(The make-or-break competitive number — path now measured end-to-end.)_
2. **Slot the architect's ranked gap inventory into §5** (landing overnight).
3. **Decide trunk promotion** — one clean `main` off the real tip, with CORE-17 status honest.
4. **Stand up `staging`** + delete the 12 dead branches (safe, mechanical).
5. **Then build**, in priority order from §5, highest-value first — with a staging env + dogfooding new-vs-old at each step (your original ask).

---

_Sources: `docs/rough-notes/iranti-core-prd.md`, `docs/backlog.md`, `docs/engineering/implementation.md`, `docs/decisions/open-decisions.md`, `docs/prds/phases/*` (all), `docs/audits/2026-07-05-iranti-architecture-audit.md`, `docs/plans/2026-07-05-core17-completion-plan.md`, `src/mcp/tools/attend.ts`, `src/library/chunks.ts`, `bench/competitive/results-recall/*`, live `git` + `pnpm` checks. Compiled from the TPM investigation (entity `project/iranti`) + main-agent direct measurement._
