# iranti positioning — kill-or-commit review (research log)

_Started 2026-08-02. Dispassionate review: should iranti exist, for whom, as what.
"Archive it" is an acceptable verdict. Written incrementally (credit-death-safe);
resume from §Resume-state._

## Ground truth about iranti (verified, not aspiration)

Local-first $0 default (embedded PGlite, no server/signup/key; Ollama optional with
heuristic degrade). Two layers: deterministic TRUTH (facts w/ provenance, confidence,
source-reliability, conflict detection, corrections + supersession, entity resolution
+ aliases, project scoping/combine, user-writable rules) + semantic RECALL (verbatim
episodes, embedded, cosine; **79.2% LongMemEval-S n=24 = chunk-RAG parity = reader
ceiling — parity, NOT superiority**). Honesty machinery (abstention, matched-vs-ambient,
never-invent). MCP-native lifecycle (~21 tools: handshake brief, pre/post attend,
write-guards). Multi-agent shared store w/ per-agent provenance. Media-as-memory
(mandatory semantic tags). Caveats: n=24, no UI, no onboarding, solo-maintained,
unpublished.

## Findings

_(appended per batch; every claim carries source + strength; vendor numbers flagged)_

### Batch 1 — the three named competitors (VERIFIED via search)

**ByteRover** (byterover.dev; strength MEDIUM — vendor+directory sources): agentic
memory-management platform for AI CODING agents specifically. MCP-compatible with
Cursor/Windsurf/Cline/Claude Code. Team-oriented: shared agent memory across a dev
team, tiered SaaS pricing (free→team→enterprise/compliance). Open-source CLI + the
"Cipher" memory layer. Cloud/team-first — NOT local-first as a default. Closest
competitor to iranti's B3 wedge (MCP lifecycle for coding agents), aimed at teams.

**Cognee** (strength STRONG — GitHub + funded-company signals): open-source
(Apache-2.0) graph-native memory, ECL pipeline → knowledge graphs. **Runs fully
in-process locally: SQLite + LanceDB + Kuzu, no external DB** — a direct overlap with
iranti's embedded-local wedge. Traction is real: 12k+ stars, 80+ contributors, $7.5M
seed, 70+ production deployments (incl. Bayer), managed cloud at $2.50/1M tokens,
free hobby tier. Verdict: the "local embedded open-source memory" slot has a funded,
adopted incumbent.

**"Obsidian" disambiguated** (strength STRONG — community sources): not one product;
an ECOSYSTEM PATTERN — an Obsidian vault (a folder of plain .md files) used as shared
agent memory over MCP. Free plugins: MCPVault, MCP Connector, Claudian, Agent MCP,
and **Agent Fleet — a two-tier self-curating memory (curated working set + append-only
ground truth, [REMEMBER] tags, nightly reflection)** — conceptually adjacent to
iranti's truth/recall split, human-readable, git-versionable, $0. This is the
strongest DEFAULT competitor: markdown + MCP already gives multi-agent shared memory
that humans can read and edit.

### Batch 2 — the rest of the field (2026 state, comparison-article sources, strength MEDIUM-STRONG)

| system | stars/traction | LME claim (flag) | local? | notes |
|---|---|---|---|---|
| Mem0 | ~48k stars | 94.4% own / **49.0% independent** | partial; graph paywalled $249/mo | the discrepancy is the story — vendor numbers unreliable |
| MemPalace | 54.1k stars | 96.6% "zero API calls" (generous-knob suspect) | ? | benchmark-marketing arms race exemplar |
| Zep | funded | 63.8% independent | **NO — retired self-hosted CE in 2025** | temporal KG w/ edge invalidation = PARTIAL truth-layer overlap, cloud-only |
| Hindsight | — | 91.4% | free self-hosted, all features | the strongest honest free competitor |
| Letta | — | 83.2% | self-hosted free | OS-inspired architecture |
| Supermemory | — | 85.4% | partial | MCP-native, indie-dev recommended |
| LangMem | — | — | free | LangGraph-native, zero infra |
| Cognee | 12k+, $7.5M | — | **YES, in-process** | "air-gapped" positioning |
| Memori | — | — | SQL-native on-prem | |

Market shape: crowded, funded, and in a benchmark-marketing arms race with numbers
that don't replicate (Mem0 94.4 vs 49.0 independent). Head-on entry with n=24 and no
distribution is not viable.

### Batch 3 — the defaults' documented pain (STRONG — community sources)

Claude Code's own memory (the real competitor for a $0 tool) has documented,
complained-about failures that map 1:1 onto iranti's truth layer:
- MEMORY.md hard 200-line cap, overflow **silently dropped**
- **Exact-keyword retrieval only** ("port conflicts" ≠ "docker-compose mapping") → iranti's semantic recall
- **Note rot**: contradictory entries, stale fixes, renamed-file references, relative
  dates gone meaningless after 30+ sessions → iranti's conflict detection, corrections,
  supersession, absolute-date conversion
- "Persistent memory is the #1 missing feature" — tens of thousands of stars across
  community memory tools = demand evidence
- Large CLAUDE.md silently burns cache-read budget

### Batch 4 — the audit wedge (B1/B6, strength MEDIUM)

Governance/agent-trust writing articulates exactly iranti's feature list: "six
governance risks trace to structural gaps **no vector database closes**; governed AI
memory requires provenance, access enforcement, staleness signals, and full decision
traces"; "every decision must be reconstructable: prompt, context, retrieval, tools,
output." No MEMORY product ships this as its core (Zep's temporal edge-invalidation is
the closest partial, cloud-only, LLM-driven). Caveat: the articulated demand is
enterprise/compliance-flavored — unreachable for a solo dev as a MARKET, but valid as
the uncontested technical claim.

## Synthesis — the verdict

**S1 — wedge ranking (kills first):**
- KILLED as sole wedge: **B4 local-first $0** (Cognee owns the funded OSS in-process
  slot; the Obsidian pattern is free) — survives only as table stakes iranti already has.
- KILLED: **B5 media-as-memory** (no demand evidence found; nice-to-have).
- WEAKENED: **B3 MCP lifecycle** (ByteRover for teams, Supermemory MCP-native; the
  handshake/attend/write-guard DISCIPLINE is unique in shape but not defensible alone).
- SURVIVES as support: **B2 abstention/never-invent** (nobody markets it; pairs with B1).
- **SURVIVES as THE wedge: B1+B6 merged — the deterministic, auditable truth layer**:
  provenance, corrections, supersession, conflict detection, decision-trace ("what did
  the agent know when it did X, who told it, what corrected it"). No memory product has
  it as core; the governance literature names it as the unclosed gap; iranti has already
  built it; and it is precisely the cure for the DOCUMENTED Claude Code memory-rot pain.

**S2 — forced positioning + audience:**
"**iranti is the only agent memory with a deterministic, auditable truth layer —
provenance, corrections, and supersession built in — for Claude Code power users whose
agent memory rots, because markdown files and vector stores can't tell you what the
agent knew, when it learned it, or what corrected it.**"
Audience: Claude Code / MCP power users (indie devs) with the documented rot pain.
Explicitly NOT: enterprise compliance (unreachable solo), benchmark-leaderboard buyers.

**S3 — go/no-go:** The world does not need another general-purpose agent-memory
product — that race is crowded, funded, and won on marketing numbers that don't
replicate. It MIGHT want an auditable one that fixes Claude Code's documented memory
rot. Recommendation: **(b+) narrow ship, cheap test, archive-without-guilt fallback** —
keep iranti as personal infrastructure + portfolio piece EITHER WAY, and run ONE cheap
public test of the S2 wedge. Do not compete on benchmarks; publish the honest
16.7→79.2 forensic ladder as the flagship artifact (an honesty story no vendor tells).

90-day falsifiable checkpoints (solo, ~10h/wk, ~$0):
- **D30**: public repo + README with the S2 positioning + the honest-benchmark
  writeup posted once (r/ClaudeAI / HN "Show"). PASS = ≥100 stars OR ≥3 unsolicited
  "I want this" signals. FAIL → stop public investment; keep personal.
- **D60**: PASS = ≥10 external installs or real issue engagement from non-NF users.
  FAIL → archive-to-personal.
- **D90**: ship the one visible wedge feature nobody has — a memory-audit view
  ("what changed in memory this week, and why: added / corrected / superseded, per
  agent, with sources"). PASS = D60 users still active.
If D30 fails, option (b) is the honest landing: the engineering story (write-guard
lifecycle, oracle harness, the isolation-bug forensics) is a strong portfolio
narrative regardless, and iranti keeps working as NF's own memory daily.

## Resume-state

- [x] Batches 1–4 complete; synthesis written; verdict delivered in chat 2026-08-02
- [ ] IF NF proceeds: D30 checklist (public repo prep, README positioning, honest-bench writeup)
