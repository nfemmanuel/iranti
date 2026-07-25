# Should iranti exist? — kill-or-commit positioning research

_Started 2026-07-25. Incremental log; resumable from §Resume-state. Standing rules:
evidence over vibes, vendor numbers flagged, "archive it" is an acceptable verdict._

## The question

Solo dev, near-zero budget, ~10 hrs/week. Given the 2026 agent-memory landscape
(ByteRover, Cognee, Mem0, Zep, Letta, Supermemory, Memobase, Mastra, Hindsight,
MemMachine, plus the free defaults — CLAUDE.md/auto-memory, ChatGPT memory), is
there a positioning + audience for which iranti should exist? If yes: ONE forced
pick. If no: say so plainly.

## iranti's verified capability list (the overlap baseline)

(a) local-first zero-cloud default — embedded PGlite, no server/signup/key; Ollama
    optional with heuristic degrade; (b) deterministic truth layer — facts w/
    provenance, confidence, source-reliability, conflict detection, corrections w/
    supersession, entity resolution + aliases, project scoping/combine/exclude,
    user rules; (c) abstention/never-invent + matched-vs-ambient labeling;
(d) MCP-native lifecycle — handshake brief, pre/post attend, write-guards, ~21
    tools; (e) multi-agent shared store w/ per-agent provenance + registry;
(f) media-as-memory w/ mandatory semantic tags; (g) semantic recall measured
    79.2% LongMemEval-S n=24 = chunk-RAG parity = reader ceiling (parity, NOT
    superiority).

## Findings

_(appended per batch)_

### Batch 1 — the three named competitors + local-first demand (VERIFIED reads of search summaries)

**ByteRover** (byterover.dev): agentic memory-management platform for AI CODING
agents specifically. MCP-native; integrates Cursor/Windsurf/Cline/Claude Code;
captures interactions, retrieves past experience; TEAM-level shared memory
("agents share memory, learn from each other's mistakes"). Free open-source
local CLI + paid cloud tiers up to compliance-minded enterprise. **Closest
competitor to iranti's MCP-lifecycle + multi-agent wedge.** Strength: funded
product org, traction unknown-but-marketed.

**Cognee** (topoteretes, Berlin): open-source Apache-2.0 memory platform; ECL
pipeline into a knowledge GRAPH + embeddings. **Runs fully embedded (SQLite +
LanceDB + KuzuDB, zero infra)** — so embedded-local-zero-server is NOT unique
to iranti. $7.5M seed (Feb 2026, Pebblebed), 17.7k+ GitHub stars, claimed 5M
SDK runs/month, 70+ orgs incl Bayer. Hosted tier $2.50/1M tokens, free hobby.
Graph/ontology-centric — no evidence (yet) of deterministic provenance/
corrections/supersession semantics or an agent-lifecycle protocol.

**Obsidian** (ambiguity resolved): the note-taking app, repurposed as agent
memory — official Agent Skills (Jan 2026) teach Claude Code its file formats;
MCP servers exist for structured ops. Community pushback is explicit: "Stop
calling it memory" — markdown files, built for humans, "not scalable long
term" (OpenClaw issue, Feb 2026). Classify as the upgraded DEFAULT (human-owned
markdown), not a purpose-built rival.

**Local-first demand**: confirmed 2026 evaluation criteria in roundups:
"local-first, MCP support, persistent memory" is the checklist; OpenMemory MCP
markets data-control philosophy; **Mem0 OSS runs fully offline** (Ollama +
local Qdrant/Chroma, Apache-2.0). Implication: local-first is DEMANDED but
increasingly TABLE STAKES — cannot be the wedge alone.

### Batch 2 — truth-layer prior art, the defaults' pain, audit demand (VERIFIED)

**Zep/Graphiti occupies part of the truth-layer wedge** (strength: STRONG — their
own docs+blog): bi-temporal facts (valid_at/invalid_at + created_at/expired_at),
supersession-not-overwrite (old edge's validity window closed, history stays
queryable), and an explicit provenance story ("How Zep tracks provenance in agent
memory"). BUT: LLM-extracted graph (not deterministic), server/cloud architecture
(Graphiti OSS wants a graph DB; Zep enterprise runs a proprietary engine), no
agent-lifecycle protocol, no abstention machinery, not $0-embedded.

**Claude Code's native memory pain is documented, specific, and current**
(strength: STRONG — docs + multiple 2026 write-ups): auto-memory rots after ~30
sessions (contradictions, renamed files, dead relative dates); only the first 200
lines / 25KB of MEMORY.md load; retrieval is literal grep and breaks at months of
history; cross-project captures stay stuck in their repo; storage is machine-local.
A third-party fix ecosystem is forming (memory plugins, memsearch, consolidators).
**Each named pain maps 1:1 to something iranti already built**: semantic recall vs
grep; corrections/supersession vs contradictions; absolute provenance vs dead
relative dates; project scoping/combine vs stuck captures; multi-agent store vs
machine-local.

**Audit/provenance demand is real and growing** (strength: MEDIUM-STRONG —
governance vendors, EU AI Act traceability mandates, memory-poisoning literature,
arXiv 2605.30771 "Eywa: Provenance-Grounded Long-Term Memory"): the canonical
poisoning-detection signal is "the agent remembers something with NO provenance
record"; prescribed prevention = provenance metadata on every entry + conflict
detection — both of which iranti has as core semantics, not add-ons.

## Synthesis

**A2 overlap in one paragraph:** local-embedded is shared with Cognee (and Mem0
OSS runs offline) → table stakes. Team/multi-agent memory is contested by
ByteRover (funded, coding-agent-focused). Bi-temporal supersession + provenance is
half-occupied by Zep — but only as a cloud/graph/LLM-extracted enterprise product.
Recall quality is commoditized (everyone sits at their reader's ceiling — proven in
the 2026-07-23 LME research). **The unoccupied cell is the COMBINATION: a
deterministic, auditable system-of-record memory (provenance + corrections +
supersession + abstention) that runs embedded, local, $0, no signup, wired into
the coding-agent lifecycle over MCP.** No product in the table occupies that cell.

**B-verdicts:** B1 truth layer — SURVIVES (half-occupied by Zep at enterprise;
empty at local/$0/deterministic; demand evidence real). B2 abstention — killed as
standalone, kept as trust feature. B3 MCP lifecycle/hive-mind — differentiated
today, fragile vs ByteRover; feature, not headline. B4 local-first — table stakes,
but load-bearing as part of the combo. B5 media — killed as wedge. B6 open field —
the decision-audit angle ("prove what the agent knew when it acted") is the novel
capability adjacent to iranti's architecture that nobody serves; it is B1 sharpened.

**S1 ranking:** 1) auditable-local-memory combo (B1×B4) — the wedge; 2) lifecycle
depth (B3) — supporting feature; 3) abstention (B2) — trust feature; killed: media,
recall-quality claims, local-first-alone, benchmark superiority.

**S2 forced pick:** "iranti is the only agent-memory layer that works like a
system of record — every fact carries provenance, corrections supersede instead of
silently overwriting, and you can see exactly what your agent knew and why — running
entirely on your machine, free, no signup." Audience: **Claude Code / MCP
coding-agent power users who have hit memory rot** (documented pain, reachable
for $0 through MCP/community channels).

**S3 verdict: NOT archive — but stop competing.** The honest read: as a *business*
racing Mem0/Zep/ByteRover/Cognee's funding, iranti loses. As a *product that should
exist*, yes: the system-of-record cell is genuinely empty, the audience's pain is
documented, and ~80% of the wedge is already built and tested. Recommendation =
narrow ship: (i) keep dogfooding as personal infrastructure (already real); (ii)
publish the minimal public version aimed exactly at the S2 wedge — one-command MCP
install for Claude Code + an honest README that leads with the rot/audit story and
the measured-parity recall number as a credibility asset. 90-day falsifiable
checkpoints: D30 — public repo, npx one-command install, README positioning live;
D60 — ≥3 unaffiliated users retained 2+ weeks OR ~100 organic stars OR ≥1
unsolicited issue/PR; D90 — any external retention at all. **If D90 shows zero
external traction: drop to personal-infra/portfolio mode deliberately and stop
spending marketing effort — that outcome is fine and pre-agreed.**

## Resume-state

- [x] Batch 1: named competitors + local-first demand
- [x] Batch 2: Zep prior art, Claude Code memory pain, audit demand
- [x] Broader-field rows: reused verified LME-research findings (Mem0 94.4 claimed
      config-unstated; Supermemory 81.6 @gpt-4o comparable row; Mastra OM 94.9
      @gpt-5-mini; Hindsight 91.4; Memobase 72.4; Letta/MemMachine thin — "unclear")
- [x] Synthesis + verdict delivered in chat 2026-07-25; doc committed
