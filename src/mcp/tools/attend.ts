// iranti_attend — Phase 1
//
// The core bidirectional call. The host calls this before responding:
//
//   WRITE side: deterministic artifacts (URLs, file paths) are extracted
//   from the incoming message and stored as facts — the host doesn't have
//   to remember to store anything.
//
//   READ side: relevant rules, recent facts, and the active checkpoint for
//   the entities in scope are returned for injection into the host's context.
//
// The response is bounded: at most MAX_FACTS_PER_ENTITY facts per entity
// hint and MAX_TOTAL_FACTS overall. Facts are relevance-ranked: keyword
// overlap between the message and fact key/value scores first, with recency
// as a tiebreaker. When no message is present, pure recency is used.
// "Return everything" stops scaling within weeks of real use — the cap is
// the contract, not an implementation detail.
//
// Phase 1.2 — context window observation: when the host passes currentContext
// (the agent's visible window), facts already present there are suppressed so
// iranti never re-injects what the agent can already see. The response reports
// how many were suppressed via `alreadyPresent`. Correction of *stale* context
// (the window holds an outdated value) is Phase 3; Phase 1.2 only suppresses.

import { z } from "zod";
import type { Fact, Rule } from "../../db/schema.js";
import {
  CHECKPOINT_KEY,
  getActiveCheckpoint,
} from "../../library/checkpoints.js";
import { upsertEntity } from "../../library/entities.js";
import {
  getProjectState,
  type ProjectStateSummary,
} from "../../library/project-state.js";
import {
  VALID_SURFACES,
  applyCorrectionSupersession,
  findFact,
  readArchivedValuesByFactIds,
  readFactsByIds,
  readRelevantFactsWithMatch,
  writeFact,
} from "../../library/facts.js";
import { getRulesForAttend } from "../../library/rules.js";
import { writeChunk, embedChunkOnWrite, searchChunksSemantic } from "../../library/chunks.js";
import { isEmbedderActive } from "../../embed/index.js";
import { learnAlias, resolveAlias } from "../../library/aliases.js";
import { normalizeKey } from "../../library/keys.js";
import { graph } from "../../graph/index.js";
import { extractor } from "../../extract/index.js";
import { EXTRACT_SOURCE, extractAliases, extractArtifacts } from "../extractor.js";
import { ensureContext } from "../context.js";
import { writeAttendLog, persistMetricCounters } from "../../library/attend-log.js";
import { trackBackground } from "../../library/background.js";
import { incrementTurnCount } from "../../library/sessions.js";
import { comprehensionMetrics } from "../../library/conflicts.js";
import { searchMedia } from "../../library/media.js";
import { getEffectiveProjectIds } from "../../library/projects.js";

export const MAX_FACTS_PER_ENTITY = 10;
export const MAX_TOTAL_FACTS = 20;
// Mid-turn is a cheap top-up — small budget so it doesn't re-inject the turn.
export const MAX_MID_TURN_FACTS = 3;
// Secondary (graph-hop) peripheral facts cap. Separate from primary budget.
export const MAX_PERIPHERAL_FACTS = 10;
// CORE-17 S2: how many semantic chunk hits an OPEN query surfaces. Chunks get
// their OWN K — they are a SEPARATE output array (AttendResult.chunks[]), NOT
// competing for the fact budget (MAX_FACTS_PER_ENTITY / MAX_TOTAL_FACTS). This
// keeps the recall tier from silently entangling with the fact ranking (plan
// §S2 K-budget decision) and preserves the byte-identical fact path.
export const MAX_CHUNK_HITS = 5;
// Layer 0d: rules are imperative and meant to be actively read/obeyed every
// turn, not browsed like facts — a long rules block defeats its own purpose
// (the "dumped every turn" failure mode). Applied AFTER situational relevance
// filtering + the existing priority-DESC sort, so critical (priority >= 100)
// rules always occupy the top slots and the highest-scoring relevant rules
// fill the rest. See PRD layer-0d-rules-enforcement.md D4.
export const MAX_RULES_PER_ATTEND = 5;

// Token budget for injection. Priority order: rules > checkpoint > primary > peripheral.
// Override via IRANTI_TOKEN_BUDGET env var (integer, tokens). Default is calibrated to
// fit a typical session's rules + checkpoint + ~15 facts within a 2k-token window.
const INJECT_BUDGET_DEFAULT = 2000;

function getInjectionBudget(): number {
  const env = process.env["IRANTI_TOKEN_BUDGET"];
  if (env) {
    const n = parseInt(env, 10);
    if (!isNaN(n) && n > 0) return n;
  }
  return INJECT_BUDGET_DEFAULT;
}

export const MAX_CORRECTIONS = 5;

// Track the last persisted metric values so we only send deltas.
// Reset to zero on process start; DB holds the cumulative all-time total.
let lastSyncedMetrics = {
  minimalConflictsChecked: 0,
  supersessions: 0,
  escalations: 0,
  deepConflictsDetected: 0,
};

// ---------------------------------------------------------------------------
// Layer 0e — project-state rollup surfacing
// ---------------------------------------------------------------------------

// "First attend of a session" latch. sessions.turnCount exists in the schema
// but is a fire-and-forget observability counter never read back by this
// module (see sessions.ts's header comment) — using it here would require an
// extra DB round trip on every attend just to check a value this in-process
// flag already knows for free. Module-level state resets naturally on
// process restart (and on vi.resetModules() in tests), which is exactly the
// semantics wanted: "first attend since this server started serving." Mirrors
// the lastSyncedMetrics pattern immediately above.
let hasAttendedThisProcess = false;

// ---------------------------------------------------------------------------
// Async edge recording — best-effort, never blocks the response
// ---------------------------------------------------------------------------

// Record co_access and governs edges after each attend that returns facts.
// Runs fire-and-forget after the response is assembled so attend latency is
// unchanged. A failure here must never surface to the caller.
//
// co_access: all-pairs among returned facts. With a cap of 20 facts that is
//            at most 190 upserts — trivial, and done concurrently.
// governs:   directed rule→fact edges for every (rule, fact) pair injected
//            together. Groundwork for graph-proximity rule triggering (Phase 3).
async function recordAttendEdges(
  returnedFacts: Fact[],
  returnedRules: Rule[],
  tenantId = "default",
  project = "default",
): Promise<void> {
  const ops: Promise<void>[] = [];

  // All-pairs co_access among returned facts.
  for (let i = 0; i < returnedFacts.length; i++) {
    for (let j = i + 1; j < returnedFacts.length; j++) {
      ops.push(
        graph.reinforceEdge(
          { type: "fact", id: returnedFacts[i]!.id },
          { type: "fact", id: returnedFacts[j]!.id },
          "co_access",
          1,
          tenantId,
          project,
        ),
      );
    }
  }

  // governs edges: each active rule → each returned fact it co-fired with.
  for (const rule of returnedRules) {
    for (const fact of returnedFacts) {
      ops.push(
        graph.reinforceEdge(
          { type: "rule", id: rule.id },
          { type: "fact", id: fact.id },
          "governs",
          1,
          tenantId,
          project,
        ),
      );
    }
  }

  await Promise.all(ops);
}

// ---------------------------------------------------------------------------
// Async semantic extraction — Phase 2b / CORE-32
// ---------------------------------------------------------------------------

// Extract durable facts from text and write them to the primary entity.
// Returns the count of facts written for telemetry.
// sourceOverride / confidenceOverride: for attendant_autowrite (context-delta
// extraction), overrides the per-fact source tag and confidence so auto-writes
// are distinguishable from agent-authored explicit writes.
const AUTOWRITE_SOURCE = "attendant_autowrite";
const AUTOWRITE_CONFIDENCE = 0.70;
// AX-9 (D5, NF ruling): on post-response, input.message is the HOST'S OWN
// summary of the turn, not user-authored text — extraction still runs (host
// summaries carry real facts) but the result is provenance-labeled and
// confidence-demoted so a fabrication harvested from host phrasing never
// carries user-grade trust. The live incident (dogfood check 3) was exactly
// this: a negated host summary minted a full-confidence "decision".
const HOST_SUMMARY_SOURCE = "host_summary_extract";

async function extractAndStore(
  message: string,
  primary: { entityType: string; entityId: string },
  sessionId: string,
  agentId: string,
  project: string,
  sourceOverride?: string,
  confidenceOverride?: number,
): Promise<number> {
  const extracted = await extractor.extract(message);
  if (extracted.length === 0) return 0;

  await upsertEntity(primary.entityType, primary.entityId);
  // Sequential on purpose: two extracted facts can share a key (e.g. two
  // "decision:" sentences in one message), and writeFact is last-write-wins.
  // Array order then deterministically decides the survivor; Promise.all would
  // race them. This runs in the fire-and-forget chain, off the response path,
  // so the extra round trips cost no user-visible latency.
  let count = 0;
  for (const fact of extracted) {
    await writeFact({
      entityType: primary.entityType,
      entityId: primary.entityId,
      key: fact.key,
      value: fact.value,
      source: sourceOverride ?? fact.source,
      confidence: confidenceOverride ?? fact.confidence,
      sessionId,
      agentId,
      project,
    });
    count++;

    // Layer 0i: an extracted correction supersedes the one live fact its
    // subject unambiguously names (same entity, same scope) — archived as
    // superseded_by_correction, never deleted. Sequential in this same
    // loop (the correction row must exist first; PGlite is
    // single-connection); a failure here must never break extraction.
    const normalizedKey = normalizeKey(fact.key);
    if (normalizedKey.startsWith("correction:")) {
      await applyCorrectionSupersession(
        primary.entityType,
        primary.entityId,
        normalizedKey,
        "default",
        project,
      ).catch((err: unknown) =>
        console.error("[iranti] correction supersession error:", err),
      );
    }
  }
  return count;
}

const entityHintSchema = z.object({
  entityType: z
    .string()
    .min(1)
    .describe("Broad category: 'user', 'project', 'system', ..."),
  entityId: z.string().min(1).describe("Identifier within the type."),
});

export const attendInputSchema = {
  entityHints: z
    .array(entityHintSchema)
    .default([])
    .describe(
      "Entities in scope for this conversation turn. The first hint is the " +
        "primary entity — extracted artifacts are stored on it.",
    ),
  message: z
    .string()
    .optional()
    .describe(
      "The latest user message, verbatim. iranti extracts and stores URLs " +
        "and file paths from it automatically.",
    ),
  currentContext: z
    .string()
    .optional()
    .describe(
      "The agent's currently visible context window, or a representative " +
        "slice of it. iranti suppresses any fact whose value is already " +
        "present here, so it never re-injects what the agent can already " +
        "see. Omit to receive all relevant facts.",
    ),
  surface: z
    .enum(VALID_SURFACES)
    .optional()
    .describe("Which AI host platform this call comes from."),
  agentName: z
    .string()
    .optional()
    .describe(
      "Agent name for the handshake. Only the first tool call's name is " +
        "used; subsequent values are ignored.",
    ),
  // Phase 3 (CORE-31): attend lifecycle phase.
  //
  //   pre-response  — full budget, full rule scan; call at turn start.
  //   mid-turn      — small budget (3 facts), no rule rescan, dedup vs recent
  //                   access; call when a new entity is discovered mid-turn.
  //   post-response — retrieval side identical to pre-response; call after the
  //                   response is sent to persist turn state.
  //
  // First attend of a session auto-bootstraps agent + session regardless of phase.
  phase: z
    .enum(["pre-response", "mid-turn", "post-response"])
    .optional()
    .default("pre-response")
    .describe(
      "Lifecycle phase: 'pre-response' (default, full budget), " +
        "'mid-turn' (small budget, no rule rescan), " +
        "'post-response' (persist + close).",
    ),
};

export const attendInput = z.object(attendInputSchema);
// Use z.input so callers (tests, hooks) can omit fields that have defaults.
// The output type (z.infer) has phase required; the input type has it optional.
export type AttendInput = z.input<typeof attendInput>;

export interface AttendResult {
  rules: Array<{ entity: string; text: string; priority: number }>;
  facts: Array<{
    entity: string;
    key: string;
    value: string;
    source: string;
    updatedAt: string;
    // Layer 0f: true when this fact MATCHED the message (keyword overlap
    // or deterministic alias resolution); false = ambient recency context.
    // A lexical claim, not a truth claim. All-false on a message nothing
    // answers — that's iranti saying "nothing here answers that."
    matched: boolean;
    // CORE-16 (D3): true when this fact was admitted by the semantic
    // (bottom-rung) tier — a similarity claim, never a lexical/exact one
    // (mutually exclusive with matched: true). Additive + omitted-when-false
    // (token-frugal "ball in pool" convention, not a dense boolean on every
    // fact): a host that ignores this field sees exactly today's payload
    // shape when the embedder is off (the default) or on every deterministic
    // hit even when it's on.
    semantic?: true;
  }>;
  // Phase 3 (CORE-15): graph-hop secondary tier. Facts within 2 hops of the
  // primary hits, weight-ordered, capped at MAX_PERIPHERAL_FACTS.
  // Each entry carries the edge relation that connects it to a primary fact.
  peripheral: Array<{
    entity: string;
    key: string;
    value: string;
    source: string;
    updatedAt: string;
    relation: string;
  }>;
  checkpoint: { entity: string; text: string; updatedAt: string } | null;
  extracted: Array<{ kind: string; value: string }>;
  // Phase 1.2: how many relevant facts were suppressed because their value
  // was already present in the host-provided currentContext. 0 when no
  // currentContext was passed.
  alreadyPresent: number;
  // CORE-17: stale-context corrections. Each entry means the host's context
  // window contains an old value for a fact that has since been updated.
  // currentValue is what the fact holds now; staleValue is what the host has.
  corrections: Array<{
    entity: string;
    key: string;
    currentValue: string;
    staleValue: string;
  }>;
  // OD-4: media objects whose description/tags keyword-match the message,
  // scoped to the entity hints in scope. Returns description + pointer only,
  // never raw bytes — bytes are large; the description is the memory.
  media: Array<{
    entity: string;
    key: string;
    description: string | null;
    mime: string;
    objectUrl: string;
    tags: string[];
  }>;
  // CORE-17 S2 (the retrieval-first recall tier): meaning-closest raw
  // conversation chunks for an OPEN, natural-language query — the region the
  // deterministic tiers structurally cannot reach (a question that shares no
  // keyword with any stored fact). ADDITIVE + omitted-when-empty (same
  // token-frugal "ball in pool" convention as `facts[].semantic` above): the
  // field is present ONLY when the router classified this read OPEN, an
  // embedder was active, AND at least one chunk cleared the similarity floor.
  // A STRUCTURED read (a known key / alias / correction fired — deterministic
  // drives, D-ROUTE) and the embedder-off default both omit it entirely, so a
  // host that ignores this field — or runs zero-infra — sees exactly today's
  // payload shape. `score` is the cosine similarity (> the chunk floor); the
  // chunk is recall context, never a truth claim (facts remain the truth
  // layer, D-FACTS-TRUTH). An OPEN query that clears the floor for nothing
  // omits the field — that emptiness is the abstention primitive S3 lifts to
  // an explicit signal (see `abstain` below).
  chunks?: Array<{ content: string; score: number }>;
  // CORE-17 S3 (the abstention gate — D-ABSTAIN / G1 never-invent made
  // first-class at RETRIEVAL time): true ONLY when this read classified OPEN,
  // an embedder was active, the semantic tier cleared the floor for NOTHING
  // (`chunks` omitted), AND the deterministic tiers produced no matched fact
  // (matchedFactIds empty). It is iranti saying, explicitly, "I have nothing
  // that answers this" — so a host declines rather than padding an answer from
  // an irrelevant chunk or an ambient recency fact.
  //
  // Relationship to Layer 0f (no-answer honesty): Layer 0f already lets a host
  // INFER no-answer from the read — an all-`matched:false` fact set is iranti
  // saying "nothing here answers that" (the doctrine documented on
  // `facts[].matched` above). S3 does not duplicate or replace that per-fact
  // lexical signal; it COMPOSES it with the semantic tier's emptiness and lifts
  // the conjunction to ONE explicit boolean, so the host no longer has to
  // reconstruct "no matched fact AND no chunk" itself. Ambient facts still flow
  // (Option B, never Option A) — `abstain` is orthogonal to whether ambient
  // context is present, exactly as Layer 0f kept `falsePositiveRateRaw` at 100%
  // by design while `matched` drove the honest metric.
  //
  // ADDITIVE + omitted-when-false (same "ball in pool" convention as
  // `facts[].semantic` / `chunks` above): a STRUCTURED read (a fact/alias/
  // correction answered it), an OPEN read that DID retrieve a chunk, and the
  // embedder-off default all omit it entirely — so a host that ignores this
  // field, or runs zero-infra, sees exactly today's payload shape. It is
  // meaningful only when the embedder is on: with it off the semantic tier is
  // always empty, so emitting `abstain` there would be a false "I checked and
  // found nothing" when nothing was ever checked — hence the isEmbedderActive()
  // guard on its computation (below), which also preserves the byte-identical
  // off-path guarantee.
  abstain?: true;
  // Phase 3 (CORE-31): protocol breadcrumb — what the host should call next.
  nextDue: string;
  // Layer 0e: "where did we leave off?" rollup. Populated ONLY on the first
  // attend of this process (a fresh session) AND only when the gap since
  // last project activity exceeds the deterministic threshold — otherwise
  // null. This mirrors Layer 0d's "don't dump it every turn" posture for
  // rules: the rollup is valuable exactly once, at reorientation time, not
  // on every subsequent call.
  projectState: ProjectStateSummary | null;
}

function entityLabel(f: { entityType: string; entityId: string }): string {
  return `${f.entityType}/${f.entityId}`;
}

// Collapse whitespace and lowercase so presence checks are robust to
// formatting differences between the stored fact and the agent's window.
function normalizeForContext(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

// True if a fact value is already present in the (already-normalized) window.
// Values shorter than the floor are never suppressed — short strings produce
// false-positive substring hits, and a missed suppression is far cheaper than
// hiding a real fact. Long values are probed by a leading slice so a verbatim
// copy in the window still matches without requiring the whole value.
const PRESENCE_MIN_LEN = 8;
const PRESENCE_PROBE_LEN = 160;
function isAlreadyPresent(value: string, normalizedHaystack: string): boolean {
  const needle = normalizeForContext(value);
  if (needle.length < PRESENCE_MIN_LEN) return false;
  const probe =
    needle.length > PRESENCE_PROBE_LEN ? needle.slice(0, PRESENCE_PROBE_LEN) : needle;
  return normalizedHaystack.includes(probe);
}

// CORE-17: stale-context correction helper.
// Given the pre-budget candidate list (ranked primary facts) and the host's
// normalised context window, return any cases where the host is holding an old
// value that has since been superseded. Looks up the most recent archived
// snapshot per candidate fact; a correction fires when the archived value IS
// in context but the current value is NOT.
async function getCorrections(
  candidates: Fact[],
  normalizedContext: string,
  tenantId = "default",
): Promise<AttendResult["corrections"]> {
  if (!normalizedContext || candidates.length === 0) return [];

  // Only facts whose current value is absent from context are candidates
  // — if the current value is already there, nothing to correct.
  const notCurrent = candidates.filter(
    (f) => !isAlreadyPresent(f.value, normalizedContext),
  );
  if (notCurrent.length === 0) return [];

  const archivedValues = await readArchivedValuesByFactIds(
    notCurrent.map((f) => f.id),
    tenantId,
  );

  const corrections: AttendResult["corrections"] = [];
  for (const fact of notCurrent) {
    if (corrections.length >= MAX_CORRECTIONS) break;
    const staleValue = archivedValues.get(fact.id);
    if (!staleValue) continue;
    if (isAlreadyPresent(staleValue, normalizedContext)) {
      corrections.push({
        entity: entityLabel(fact),
        key: fact.key,
        currentValue: fact.value,
        staleValue,
      });
    }
  }
  return corrections;
}

// The full attend pipeline, separated from MCP plumbing so integration
// tests can call it directly against the database.
// Compute the protocol breadcrumb based on the current phase.
function computeNextDue(phase: string): string {
  switch (phase) {
    case "pre-response":
      return "iranti_attend(phase='post-response') due after response; iranti_attend(phase='mid-turn') available if new entities discovered";
    case "mid-turn":
      return "iranti_attend(phase='post-response') due after response";
    case "post-response":
      return "iranti_attend(phase='pre-response') due at next user turn";
    default:
      return "iranti_attend(phase='post-response') due after response";
  }
}

// CORE-17 S2 — the deterministic query router (no LLM — PRD G1). This is the
// reconciliation of exact-first with semantic-primary (D-ROUTE): deterministic
// DRIVES (exact-first wins whenever it has an answer); semantic takes the wheel
// only when deterministic can't see the road — an OPEN, natural-language recall
// with no key to look up (PRD re-ratified §8).
//
//   STRUCTURED  <- the deterministic tiers already answered this read: a
//                  keyword/exact fact matched, an alias resolved (both land in
//                  matchedFactIds — facts.ts hasKeyTokenMatch + attend.ts:612),
//                  OR a stale-context correction fired (corrections). The
//                  exact-first path stays SUPREME and UNCHANGED — no chunk read.
//   OPEN        <- otherwise: nothing deterministic matched, so this is exactly
//                  the region lexical recall structurally cannot reach. Run
//                  semantic chunk recall as the primary find-it path (additive
//                  in chunks[], never displacing facts[]).
//
// JUDGMENT CALL (flagged for the architect): the plan names the helper
// classifyQuery(input), implying classification from the raw input. But the
// three STRUCTURED signals the plan itself lists — "resolve an exact key /
// alias fires / correction fires" — are OUTCOMES of the deterministic read in
// this codebase (keys are derived, not caller-named; alias/correction are
// resolved against the store). So the router classifies from the read RESULT,
// not the raw input string. This is both the rule the plan's own words describe
// and the strictly safer one: the deterministic tiers speak first, and the
// chunk read is additive w.r.t. the fact/determinism output (it can only ADD
// context on a misroute, never remove or reorder a fact hit — the §S2
// highest-design risk mitigation). Its sole write is chunk access-telemetry
// (lastAccessedAt/accessCount on the chunks table only — never facts/
// fact_archive), so the determinism guarantee stays intact (architect
// ratification 2026-07-05: "additive w.r.t. facts", not "purely read-only"). A future
// input-only signal (e.g. an explicit named-key param) can be OR'd in here
// without changing any call site.
type QueryClass = "structured" | "open";
function classifyQuery(signals: {
  matchedFactCount: number;
  correctionCount: number;
}): QueryClass {
  return signals.matchedFactCount > 0 || signals.correctionCount > 0
    ? "structured"
    : "open";
}

export async function attend(input: AttendInput): Promise<AttendResult> {
  const startTime = Date.now();
  const ctx = await ensureContext(input.agentName);
  const hints = input.entityHints ?? [];
  const phase = input.phase ?? "pre-response";
  const isMidTurn = phase === "mid-turn";

  // Layer 0 (D5/D6/D7): the writing project is always the single current
  // project (writes never target the combined/effective set — combine
  // affects reads only, §11.6). Reads span the effective set: the current
  // project plus anything actively combined with it.
  const currentProject = ctx.project.id;
  const effectiveProjectIds = await getEffectiveProjectIds(currentProject);

  // ---- WRITE side: extract artifacts from the message ----------------------
  // Skipped for mid-turn: it's a read-only top-up triggered by discovery.
  // Extracted facts land on the primary entity (first hint). With no hints,
  // they land on the session entity so they are at least recoverable.
  const primary = hints[0] ?? {
    entityType: "session",
    entityId: ctx.session.id,
  };

  const artifacts = !isMidTurn && input.message ? extractArtifacts(input.message) : [];

  if (artifacts.length > 0) {
    await upsertEntity(primary.entityType, primary.entityId);
    for (const artifact of artifacts) {
      await writeFact({
        entityType: primary.entityType,
        entityId: primary.entityId,
        key: artifact.key,
        value: artifact.value,
        source: EXTRACT_SOURCE,
        surface: input.surface,
        sessionId: ctx.session.id,
        agentId: ctx.agent.id,
        project: currentProject,
      });
    }

    // Layer 0c (entity resolution): learn any nickname declared for an
    // artifact in THIS message ("everyone calls it 'the figma file'").
    // Deterministic, heuristic-only — see extractAliases's header comment.
    // Aliases land on the same primary entity the artifact itself did, and
    // are project-scoped exactly like the fact they point to (currentProject,
    // never the effective/combined set — matches writeFact's write-attribution
    // rule, §11.6 of the Layer 0 PRD).
    for (const alias of extractAliases(input.message!, artifacts)) {
      await learnAlias({
        entityType: primary.entityType,
        entityId: primary.entityId,
        rawAlias: alias.rawAlias,
        factKey: alias.factKey,
        source: EXTRACT_SOURCE,
        project: currentProject,
      });
    }
  }

  // ---- READ side: rules + recent facts + checkpoint ------------------------
  // Mid-turn skips the rule rescan (rules don't change within a turn and the
  // rescan was already done by the pre-response attend).
  // Layer 0d: input.message activates situational relevance filtering inside
  // getRulesForAttend (undefined when no message is present preserves the
  // pre-Layer-0d unfiltered behavior — see rules.ts's header comment). The
  // result is then capped at MAX_RULES_PER_ATTEND, after the priority-DESC
  // sort getRulesForAttend already applies, so the cap always keeps the
  // highest-priority/most-relevant rules first.
  const rules = isMidTurn
    ? []
    : (await getRulesForAttend(hints, "default", effectiveProjectIds, input.message)).slice(
        0,
        MAX_RULES_PER_ATTEND,
      );

  // Mid-turn uses a smaller fact budget: it's a discovery top-up, not a full
  // context load. Per-entity cap is also reduced proportionally.
  const totalBudget = isMidTurn ? MAX_MID_TURN_FACTS : MAX_TOTAL_FACTS;
  const perEntityCap = isMidTurn
    ? Math.max(1, Math.ceil(MAX_MID_TURN_FACTS / Math.max(1, hints.length)))
    : MAX_FACTS_PER_ENTITY;

  // Layer 0f: ids of facts that MATCHED the message (keyword overlap, or a
  // deterministic alias resolution) vs ambient recency context. Threaded to
  // the response as facts[].matched so a host can tell "this relates to
  // what was asked" from "this is just recent background" — the no-answer
  // honesty fix (a query nothing answers now returns only matched:false
  // entries instead of indistinguishable confident-looking facts).
  const matchedFactIds = new Set<string>();
  // CORE-16: ids filled by the semantic (bottom-rung) tier — additive
  // `facts[].semantic` label, D3: NEVER also present in matchedFactIds (a
  // similarity hit is never mistaken for a lexical/exact one). Empty when
  // the embedder is off (the default) or when deterministic tiers already
  // filled the entity's budget.
  const semanticFactIds = new Set<string>();

  const factsPerEntity = await Promise.all(
    hints.map(async (h) => {
      const { facts: relevant, matchedIds, semanticIds } = await readRelevantFactsWithMatch(
        h.entityType,
        h.entityId,
        perEntityCap,
        input.message,
        "default",
        effectiveProjectIds,
      );
      for (const id of matchedIds) matchedFactIds.add(id);
      for (const id of semanticIds) semanticFactIds.add(id);

      // Layer 0c (entity resolution): an alias shares zero tokens with the
      // fact it names by definition ("the figma file" vs a Figma URL), so
      // keyword-overlap scoring in readRelevantFactsByEntity structurally
      // cannot find it. Resolve any alias the message matches for this
      // entity and GUARANTEE a hit is present — prepended, so it wins the
      // entity's own rank-1 slot — rather than hoping it scores well
      // competing against the keyword-ranked candidates (see PRD D6).
      if (!input.message) return relevant;
      const matchedAlias = await resolveAlias(
        h.entityType,
        h.entityId,
        input.message,
        "default",
        effectiveProjectIds,
      );
      if (!matchedAlias) return relevant;

      const targetFact = await findFact(
        h.entityType,
        h.entityId,
        matchedAlias.factKey,
        "default",
        effectiveProjectIds,
      );
      if (!targetFact) return relevant;

      // Surface the alias itself as a retrievable "alias:<slug>" fact
      // (normalizeKey("alias:" + the learned phrase) — e.g. "the figma
      // file" -> "alias:the-figma-file"), carrying the target's current
      // value. This is a synthesized VIEW of the target fact, not a second
      // stored row: the underlying source of truth stays the one fact at
      // matchedAlias.factKey. Reuses the target's id so graph edge
      // recording continues to accrue against the real fact even when it's
      // found by nickname.
      const aliasFact: Fact = {
        ...targetFact,
        key: normalizeKey(`alias:${matchedAlias.alias}`),
      };
      // An alias resolution IS a match (the one deterministic thing we know
      // answers the query), even though it shares zero tokens (Layer 0f).
      matchedFactIds.add(targetFact.id);
      if (relevant.some((f) => f.key === aliasFact.key)) return relevant;

      // The alias view REPLACES any same-id entry keyword scoring found
      // independently — two entries sharing one fact id must never coexist
      // in the returned list (review findings: the all-pairs co_access loop
      // in recordAttendEdges would insert a fact:X<->fact:X self-loop edge,
      // and getCorrections would emit a duplicate correction for the same
      // superseded fact). One id, one entry; the alias-keyed view wins the
      // slot because it is the one deterministic match for the query.
      const withoutTarget = relevant.filter((f) => f.id !== targetFact.id);

      // Prepend and re-cap at perEntityCap: the alias hit takes the rank-1
      // slot (it's the one deterministic thing we KNOW answers the query),
      // pushing out the lowest-ranked keyword match if the list was already
      // full — never silently growing the per-entity budget.
      return [aliasFact, ...withoutTarget].slice(0, perEntityCap);
    }),
  );
  const ranked = factsPerEntity
    .flat()
    // The checkpoint is returned separately — don't duplicate it here.
    .filter((f: Fact) => f.key !== CHECKPOINT_KEY)
    // When a message is present, each entity's facts are already
    // relevance-ranked by readRelevantFactsByEntity — do not re-sort by
    // recency or the ranking is undone. Without a message, sort by recency.
    .sort((a, b) =>
      input.message ? 0 : b.updatedAt.getTime() - a.updatedAt.getTime(),
    );

  // Phase 1.2 — context window observation. Suppress facts already present in
  // the host-reported window BEFORE applying the total cap, so the injected
  // budget is filled with facts the agent does not already hold. Suppression
  // counts toward `alreadyPresent` for token-saving measurement.
  let alreadyPresent = 0;
  let suppressedChars = 0;
  const visible = input.currentContext
    ? (() => {
        const haystack = normalizeForContext(input.currentContext);
        return ranked.filter((f: Fact) => {
          if (isAlreadyPresent(f.value, haystack)) {
            alreadyPresent++;
            suppressedChars += f.value.length;
            return false;
          }
          return true;
        });
      })()
    : ranked;

  const returnedFacts = visible.slice(0, totalBudget);

  const checkpoint = await getActiveCheckpoint(hints, "default", effectiveProjectIds);

  // Layer 0e: compute the project-state rollup ONLY on the first
  // non-mid-turn attend of this process, and only surface it when the gap
  // since last activity is long — see PRD Decision 5/6. Mid-turn calls
  // neither compute the rollup nor claim the latch (they're deliberately
  // cheap top-ups, same reasoning as the peripheral-facts skip below) — a
  // host whose first call in a fresh process happens to be mid-turn must
  // not burn the one-shot surfacing before its real pre-response arrives
  // (review finding).
  //
  // TRANSPORT SCOPE (review finding): this latch is module-level, i.e.
  // once per PROCESS. Under the stdio transport (one process per host
  // session) that equals once per session — the intended semantics. Under
  // the HTTP transport (src/mcp/http.ts, one long-lived process serving
  // many callers) the rollup fires at most once for the server's lifetime:
  // no cross-project leak (the process is pinned to one project by
  // ensureContext), but reorientation-after-a-gap is effectively a
  // stdio-only guarantee until HTTP grows per-session identity. Documented
  // in the PRD §9.
  let projectState: ProjectStateSummary | null = null;
  if (!isMidTurn && !hasAttendedThisProcess) {
    hasAttendedThisProcess = true;
    const rollup = await getProjectState(effectiveProjectIds);
    if (rollup.isLongGap) projectState = rollup;
  }

  // ---- SECONDARY PASS: graph-hop peripheral retrieval (CORE-15) ------------
  // Walk up to 2 hops from each primary fact. Collect fact-type neighbor IDs,
  // deduplicate against primary hits, sort by edge weight, cap, look up.
  // Skipped for mid-turn — that's a cheap top-up, not a full retrieval.
  const peripheralFacts: AttendResult["peripheral"] = [];
  if (!isMidTurn && returnedFacts.length > 0) {
    const primaryIds = new Set(returnedFacts.map((f) => f.id));
    const checkpointFactId = checkpoint?.id;

    const edgeLists = await Promise.all(
      returnedFacts.map((f) =>
        graph.getNeighbors(
          { type: "fact", id: f.id },
          { depth: 2, limit: 20 },
          "default",
          effectiveProjectIds,
        ),
      ),
    );

    // candidates: neighborFactId → { relation, weight } (highest-weight edge wins)
    const candidates = new Map<string, { relation: string; weight: number }>();
    for (const edges of edgeLists) {
      for (const edge of edges) {
        for (const [nodeType, nodeId] of [
          [edge.sourceType, edge.sourceId],
          [edge.targetType, edge.targetId],
        ] as [string, string][]) {
          if (nodeType !== "fact") continue;
          if (primaryIds.has(nodeId)) continue;
          if (checkpointFactId && nodeId === checkpointFactId) continue;
          const existing = candidates.get(nodeId);
          if (!existing || existing.weight < edge.weight) {
            candidates.set(nodeId, { relation: edge.relation, weight: edge.weight });
          }
        }
      }
    }

    if (candidates.size > 0) {
      const sorted = Array.from(candidates.entries())
        .sort((a, b) => b[1].weight - a[1].weight)
        .slice(0, MAX_PERIPHERAL_FACTS);

      const neighborFacts = await readFactsByIds(
        sorted.map(([id]) => id),
        "default",
        effectiveProjectIds,
      );
      const factById = new Map(neighborFacts.map((f) => [f.id, f]));

      for (const [id, meta] of sorted) {
        const fact = factById.get(id);
        if (!fact || fact.isArchived) continue;
        peripheralFacts.push({
          entity: entityLabel(fact),
          key: fact.key,
          value: fact.value,
          source: fact.source,
          updatedAt: fact.updatedAt.toISOString(),
          relation: meta.relation,
        });
      }
    }
  }

  // ---- CORE-33: token-budgeted injection ----------------------------------
  // Priority order: rules > checkpoint > primary > peripheral.
  // Items that exceed the remaining budget are dropped; their char counts
  // accumulate into suppressedChars so suppressed_tokens_est covers both
  // context-window suppression (Phase 1.2) and budget truncation (CORE-33).
  // est() is a deliberate approximation (~4 chars/token). It over- or
  // under-counts CJK and code-heavy values, but the budget is a soft guardrail,
  // not an exact accounting — a real tokenizer isn't worth the dependency here.
  const est = (text: string) => Math.ceil(text.length / 4);
  let budgetRemaining = getInjectionBudget();
  let budgetSuppressedChars = 0;

  // Charge one item against the remaining budget. Deduct and keep when it fits;
  // otherwise record the dropped chars (for suppressed_tokens_est) and reject.
  // Called in priority order — rules, then checkpoint, then primary, then
  // peripheral — so earlier tiers win the budget.
  const fitsBudget = (text: string): boolean => {
    const t = est(text);
    if (budgetRemaining >= t) { budgetRemaining -= t; return true; }
    budgetSuppressedChars += text.length;
    return false;
  };

  const budgetedRuleList = rules.filter((r) => fitsBudget(r.text));

  let budgetedCheckpoint = checkpoint;
  if (checkpoint && !fitsBudget(checkpoint.value)) budgetedCheckpoint = undefined;

  const budgetedFacts = returnedFacts.filter((f) => fitsBudget(f.value));

  const budgetedPeripheral = peripheralFacts.filter((pf) => fitsBudget(pf.value));

  suppressedChars += budgetSuppressedChars;

  // CORE-17: stale-context corrections. Fires when the host provides a
  // currentContext window; without it there is no comparison source.
  const normalizedContext = input.currentContext
    ? normalizeForContext(input.currentContext)
    : "";
  const corrections = normalizedContext
    ? await getCorrections(ranked, normalizedContext)
    : [];

  // CORE-17 S2 — read path + query router (the retrieval-first recall tier).
  // Classify this read deterministically now that BOTH STRUCTURED signals are
  // known (matchedFactIds — keyword/exact/alias hits; corrections — stale
  // context). STRUCTURED keeps the exact-first path above byte-identical (no
  // chunk read at all). OPEN additionally runs semantic chunk recall over the
  // project's chunk pool and surfaces the meaning-closest episodes — the region
  // lexical recall structurally cannot reach (D-ROUTE / D-PRIMARY).
  //
  // Mirrors the CORE-16 read-then-surface shape (readRelevantFactsWithMatch is
  // called in the read side and its ids are threaded into the output — :561):
  // call searchChunksSemantic here, thread its hits into the chunks[] block in
  // the return object below. The whole cost is guarded on isEmbedderActive()
  // FIRST (exactly as fillRemainingWithSemantic, facts.ts:840) so the default
  // embedder-off path pays nothing and its output shape is unchanged. Scoped to
  // effectiveProjectIds — the same effective (combined) read set every other
  // read spans (:473) — so chunk recall isn't silently narrower than fact
  // recall; cross-project isolation is enforced by that scope + tested. Skipped
  // on mid-turn only if there's no message; a mid-turn OPEN recall query is a
  // legitimate discovery top-up and SHOULD retrieve. Chunks get their own K
  // (MAX_CHUNK_HITS) — a separate array, never competing for the fact budget.
  // An empty result (below-floor or embedder off) leaves chunkHits [] and the
  // field is omitted — the abstention primitive S3 lifts to an explicit signal.
  //
  // CORE-17 router lever (2026-07): chunk recall now runs whenever there is a
  // message AND the embedder is on — NOT only on OPEN reads. Gating chunks
  // behind "no fact matched" (queryClass === "open") suppressed them for any
  // query that happened to hit an ambient recency fact, measured at 45.8% recall
  // vs the concept prototype's ~79% (the prototype always surfaces its top-K
  // chunks). Chunks now ride ALONGSIDE facts on STRUCTURED reads too; the
  // consumer sees both and decides. queryClass still drives ONLY the abstain
  // signal below — unchanged: abstain iff open + no chunk + no fact.
  const queryClass = classifyQuery({
    matchedFactCount: matchedFactIds.size,
    correctionCount: corrections.length,
  });
  let chunkHits: AttendResult["chunks"] = undefined;
  if (input.message && isEmbedderActive()) {
    const hits = await searchChunksSemantic(
      input.message,
      MAX_CHUNK_HITS,
      "default",
      effectiveProjectIds,
    ).catch((err: unknown) => {
      // A recall failure must never break the deterministic response — the
      // fact path already produced its answer. Degrade to no chunks (today's
      // shape), same fail-soft posture as the media tier's .catch below.
      console.error("[iranti] chunk recall error:", err);
      return [];
    });
    if (hits.length > 0) {
      chunkHits = hits.map((h) => ({ content: h.content, score: h.score }));
    }
  }

  // CORE-17 S3 — the abstention gate (D-ABSTAIN / G1 never-invent made
  // first-class at retrieval time). This LIFTS the S2 empty-chunk primitive
  // (searchChunksSemantic returning [] below floor leaves chunkHits undefined)
  // to an explicit AttendResult.abstain, conjoined with the deterministic
  // tiers having produced no matched fact — so the host declines rather than
  // padding an answer from an irrelevant chunk or an ambient recency fact.
  //
  // The gate requires BOTH emptinesses (PRD D-ABSTAIN: "below floor AND no
  // fact hit", not either/or): no chunk cleared the floor (chunkHits omitted)
  // AND matchedFactIds is empty. A matched fact SUPPRESSES abstention — the
  // deterministic tier answered it. Note queryClass === "open" ALREADY implies
  // matchedFactIds.size === 0 && corrections.length === 0 (that is exactly what
  // classifyQuery routes on), so the explicit matchedFactIds check below is
  // redundant with the router today; it is kept verbatim from the plan's
  // written expression so the invariant is self-evident and stays correct if a
  // future input-only OPEN signal is ever OR'd into classifyQuery.
  //
  // Guarded on isEmbedderActive() so it is emitted ONLY when the semantic tier
  // actually ran: with the embedder off, chunk recall never fires, so an
  // unguarded `abstain` would be a false "I checked and found nothing" when
  // nothing was checked — AND it would perturb the byte-identical off-path
  // payload (every OPEN read would gain the field). Both reasons make the guard
  // mandatory. This COMPOSES with, and does not replace, Layer 0f: ambient
  // facts still flow; abstain is the explicit conjunction of "no chunk" with
  // Layer 0f's "no matched fact" that a host previously had to infer.
  const abstain =
    queryClass === "open" &&
    isEmbedderActive() &&
    chunkHits === undefined &&
    matchedFactIds.size === 0;

  // OD-4: media tier — keyword search over description_text / tags for the
  // entities in scope. Only fires when there is a message to match against,
  // and only for pre/post-response phases (skip on mid-turn cheap top-ups).
  const mediaHits: AttendResult["media"] = [];
  if (!isMidTurn && input.message) {
    for (const hint of hints) {
      const hits = await searchMedia(input.message, {
        entityType: hint.entityType,
        entityId: hint.entityId,
        tenantId: "default",
        project: effectiveProjectIds,
        limit: 3,
      }).catch(() => []);
      for (const h of hits) {
        mediaHits.push({
          entity: h.entity,
          key: h.key,
          description: h.description,
          mime: h.mime,
          objectUrl: h.objectUrl,
          tags: h.tags,
        });
      }
    }
  }

  // Route media hits through fitsBudget at lowest priority (after peripheral)
  // so they cannot blow the 2000-token injection contract.
  const budgetedMedia = mediaHits.filter((m) =>
    fitsBudget((m.description ?? "") + " " + m.tags.join(" ")),
  );

  // Phase 2.5 / CORE-32 — fire-and-forget chain: extraction → log → metrics.
  // Chained so facts_extracted in the log reflects the actual write count.
  // None of these must block the response.
  const latencyMs = Date.now() - startTime;
  const injectedChars =
    budgetedFacts.reduce((s, f) => s + f.value.length, 0) +
    budgetedRuleList.reduce((s, r) => s + r.text.length, 0);

  // Snapshot metric deltas before the async chain — conflicts may fire
  // during extraction; cursor advances only after persist succeeds.
  const snapshot = { ...comprehensionMetrics };
  const metricDelta = {
    minimalConflictsChecked:
      snapshot.minimalConflictsChecked - lastSyncedMetrics.minimalConflictsChecked,
    supersessions: snapshot.supersessions - lastSyncedMetrics.supersessions,
    escalations: snapshot.escalations - lastSyncedMetrics.escalations,
    deepConflictsDetected:
      snapshot.deepConflictsDetected - lastSyncedMetrics.deepConflictsDetected,
  };

  // Phase 2a — async edge recording — and the extraction/log/metrics chain
  // above are collected into ONE detached, sequential chain rather than
  // several independent `void`-fired ones. All of it is still fire-and-forget
  // relative to the response (this whole IIFE runs after `return` below, off
  // the response path), so response latency is unaffected either way. But
  // several independent detached chains hitting the DB concurrently is safe
  // on postgres-js (a connection pool) and NOT safe on embedded PGlite
  // (Layer 0, single connection) — running them concurrently was observed to
  // wedge the process during PGlite engine testing. Sequencing them here
  // costs nothing (nobody awaits this chain) and is correct on both engines.
  // trackBackground (not bare `void`) so closeDb can settle this chain
  // before tearing down the connection — RULE-2 root fix; see background.ts.
  // Held in a local (instead of inlined into trackBackground) so the
  // IRANTI_EXTRACT_SYNC path below can await it — the default path is
  // byte-identical to before (trackBackground(chain), still detached).
  const postAttendChain = (async () => {
    // CORE-17 S1 (write path): persist the raw turn as a chunk and embed it
    // fire-and-forget, so the retrieval-first recall pool actually fills.
    // Mirrors writeFact's post-commit embed hook (facts.ts:508 →
    // embedFactOnWrite): writeChunk is one insert (always runs); the embed is
    // isEmbedderActive()-guarded INSIDE embedChunkOnWrite (chunks.ts:120), so
    // the default embedder-off path writes the row and no-ops the vector —
    // zero cost beyond the one insert, byte-identical retrieval to today.
    // Gated on !isMidTurn && input.message (same gate as artifact extraction,
    // :484) so a mid-turn read-only top-up never seeds a chunk. Scoped to
    // currentProject — the single attributing project, never the effective/
    // combined read set (§11.6), exactly as writeFact/learnAlias above.
    // It rides in THIS chain (not a bare trackBackground at the write site) so
    // the IRANTI_EXTRACT_SYNC gate below awaits it for deterministic
    // tests/bench, just like extraction. A failure here must never surface.
    if (!isMidTurn && input.message) {
      const message = input.message;
      const { id } = await writeChunk(
        {
          content: message,
          sessionId: ctx.session.id,
          agentId: ctx.agent.id,
          surface: input.surface,
          entityHint: `${primary.entityType}/${primary.entityId}`,
        },
        "default",
        currentProject,
      );
      await embedChunkOnWrite(id, message).catch((err: unknown) =>
        console.error("[iranti] chunk embed error:", err),
      );
    }

    if (budgetedFacts.length >= 2 || budgetedRuleList.length > 0) {
      // Layer 0 (D7): edges are tagged to the ATTENDING project (currentProject),
      // never a combined partner — this edge records "these were co-accessed
      // while attending in project X," which is true regardless of whether
      // some of the source facts physically live in a combined partner
      // project. Writes never target the effective/combined set (§11.6).
      await recordAttendEdges(budgetedFacts, budgetedRuleList, "default", currentProject).catch(
        (err: unknown) => console.error("[iranti] edge recording error:", err),
      );
    }

    let factsExtracted = 0;

    // CORE-32: extraction is the primary write path.
    // pre/post phases: extract from latestMessage (same as Phase 2b).
    // post-response additionally: extract from currentContext (the full turn
    // payload including the assistant response), tagged attendant_autowrite at
    // reduced confidence so auto-writes are distinguishable in reliability scoring.
    if (!isMidTurn && input.message) {
      // AX-9 (D5): ONE call site serves both phases — the branch below is
      // the entire user-vs-host distinction. pre-response message = the
      // user's own words, full trust; post-response message = the host's
      // summary, demoted (see HOST_SUMMARY_SOURCE above). Getting this
      // branch wrong in either direction is pinned by a two-sided test.
      const hostAuthored = phase === "post-response";
      factsExtracted += await extractAndStore(
        input.message, primary, ctx.session.id, ctx.agent.id, currentProject,
        hostAuthored ? HOST_SUMMARY_SOURCE : undefined,
        hostAuthored ? AUTOWRITE_CONFIDENCE : undefined,
      );
    }
    if (phase === "post-response" && input.currentContext) {
      factsExtracted += await extractAndStore(
        input.currentContext, primary, ctx.session.id, ctx.agent.id, currentProject,
        AUTOWRITE_SOURCE, AUTOWRITE_CONFIDENCE,
      );
    }

    await writeAttendLog({
      sessionId: ctx.session.id,
      agentId: ctx.agent.id,
      surface: input.surface,
      factCount: budgetedFacts.length,
      ruleCount: budgetedRuleList.length,
      alreadyPresent,
      injectedChars,
      injectedTokensEst: Math.floor(injectedChars / 4),
      suppressedTokensEst: Math.floor(suppressedChars / 4),
      latencyMs,
      phase,
      factsExtracted,
      correctionsCount: corrections.length,
    });

    await incrementTurnCount(ctx.session.id).catch((err: unknown) =>
      console.error("[iranti] turn count error:", err),
    );

    await persistMetricCounters(metricDelta);
    lastSyncedMetrics = snapshot;
  })().catch((err: unknown) =>
    console.error("[iranti] async post-attend chain error:", err),
  );
  trackBackground(postAttendChain);
  // Benchmark/test determinism: IRANTI_EXTRACT_SYNC=1 makes attend BLOCK until
  // the extraction chain completes, so a caller that ingests-then-queries in
  // the same process doesn't race the detached chain. Unset (default) keeps the
  // fire-and-forget behavior — production response latency is unchanged. This
  // changes only WHEN extraction lands, never WHAT is extracted, so it does not
  // bias any measurement of retrieval quality.
  if (process.env["IRANTI_EXTRACT_SYNC"] === "1") {
    await postAttendChain;
  }

  return {
    rules: budgetedRuleList.map((r) => ({
      entity: entityLabel(r),
      text: r.text,
      priority: r.priority,
    })),
    facts: budgetedFacts.map((f) => ({
      entity: entityLabel(f),
      key: f.key,
      value: f.value,
      source: f.source,
      updatedAt: f.updatedAt.toISOString(),
      matched: matchedFactIds.has(f.id),
      ...(semanticFactIds.has(f.id) ? { semantic: true as const } : {}),
    })),
    peripheral: budgetedPeripheral,
    checkpoint: budgetedCheckpoint
      ? {
          entity: entityLabel(budgetedCheckpoint),
          text: budgetedCheckpoint.value,
          updatedAt: budgetedCheckpoint.updatedAt.toISOString(),
        }
      : null,
    extracted: artifacts.map((a) => ({ kind: a.kind, value: a.value })),
    alreadyPresent,
    corrections,
    media: budgetedMedia,
    // CORE-17 S2: omitted-when-empty (the same "ball in pool" convention as
    // facts[].semantic above) — present ONLY for an OPEN query with an active
    // embedder that cleared the chunk floor for something. STRUCTURED reads and
    // the embedder-off default omit it, so the payload shape is byte-identical
    // to today on the exact-first path and the zero-infra path.
    ...(chunkHits ? { chunks: chunkHits } : {}),
    // CORE-17 S3: omitted-when-false (same "ball in pool" convention as
    // chunks/facts[].semantic above) so the byte-identical off-path and the
    // STRUCTURED/OPEN-with-a-hit payloads are unchanged; present as `true` only
    // when the abstention gate fired (OPEN + embedder on + no chunk + no
    // matched fact) — an explicit "nothing here answers this."
    ...(abstain ? { abstain: true as const } : {}),
    nextDue: computeNextDue(phase),
    projectState,
  };
}
