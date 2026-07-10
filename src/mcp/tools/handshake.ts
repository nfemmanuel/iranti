// iranti_handshake — session start
//
// The iranti protocol (SessionStart) opens every session with a handshake:
// the host registers, iranti loads operating rules, and returns the initial
// working-memory brief that primes the agent BEFORE any user message arrives
// (docs/specs/intelligence/bidirectional-attendant.md §"The handshake";
// docs/technical/mcp-tool-surface.md §iranti_handshake).
//
// In this rebuild the handshake logic already lives inside ensureContext()
// (auto-register agent + open session + resolve project — the "auto-register
// on first tool call, first-call-wins" model documented in
// docs/engineering/implementation.md §Phase 1). The old daemon additionally
// exposed a *tool* that returned a brief; the new server folded the retrieval
// half into the first iranti_attend and never surfaced an explicit tool. This
// module factors the reusable piece back out: it performs the identity
// handshake, then reuses the canonical attend() retrieval pipeline to build
// the brief — so there is ONE retrieval path, not a second parallel shape.
//
// Contract (mirrors the old server + the doc spec as closely as the internal
// logic allows):
//   Input  — task (the initial objective, used as the retrieval query),
//            plus optional agentName/project for continuity.
//   Output — a working-memory brief:
//     * session confirmation  (agent identity, session id, project)
//     * operating rules       (getRulesForAttend, via attend)
//     * initial context brief (relevant facts + active checkpoint +
//                              the "where did we leave off?" project-state
//                              rollup for the current project)

import { z } from "zod";
import { ensureContext } from "../context.js";
import { attend, type AttendResult } from "./attend.js";
import {
  getProjectState,
  type ProjectStateSummary,
} from "../../library/project-state.js";
import { getEffectiveProjectIds } from "../../library/projects.js";

export const handshakeInputSchema = {
  task: z
    .string()
    .optional()
    .describe(
      "The initial task or objective for this session, in the host's words. " +
        "Used as the retrieval query for the opening working-memory brief so " +
        "the most relevant rules and facts for what you're about to do are " +
        "surfaced up front. Omit for a pure reorientation (recency-ranked).",
    ),
  agentName: z
    .string()
    .optional()
    .describe(
      "Agent name for continuity across sessions. Only the first tool call's " +
        "name fixes the agent for this server process (first-call-wins).",
    ),
};

export const handshakeInput = z.object(handshakeInputSchema);
// z.input so callers can omit the optional fields.
export type HandshakeInput = z.input<typeof handshakeInput>;

export interface HandshakeResult {
  // ---- Session confirmation ----
  agent: { id: string; name: string };
  session: { id: string };
  project: { id: string; source: string };
  // Echo of the objective the session opened with (null when none given).
  objective: string | null;
  // ---- Operating rules for this session ----
  rules: AttendResult["rules"];
  // ---- Initial context brief (relevant memory for the current project) ----
  facts: AttendResult["facts"];
  checkpoint: AttendResult["checkpoint"];
  // "Where did we leave off?" rollup. Unlike attend (which surfaces this only
  // after a long gap), the handshake ALWAYS includes it — handshake IS the
  // reorientation moment, so the brief should carry it whenever there's
  // project activity to report.
  projectState: ProjectStateSummary | null;
  // Protocol breadcrumb — what the host should call next.
  nextDue: string;
}

// Perform the session-start handshake and return the initial working-memory
// brief. Separated from MCP plumbing (register.ts) so integration tests can
// call it directly against the database, matching every other tool here.
export async function handshake(
  input: HandshakeInput = {},
): Promise<HandshakeResult> {
  // Identity handshake: auto-register agent, open session, resolve project.
  // This is the same call every other tool makes; running it here just means
  // the FIRST thing the session does is the explicit handshake the protocol
  // expects, rather than folding it silently into the first attend.
  const ctx = await ensureContext(input.agentName);

  // Reuse the canonical attend() retrieval pipeline for the brief — one
  // retrieval path, not a second parallel one. The task is the query; the
  // primary entity is this project (the scope a handshake reorients within).
  // pre-response phase = full rule scan + full fact budget, which is exactly
  // the "prime the agent before the first message" posture the brief wants.
  const brief = await attend({
    entityHints: [{ entityType: "project", entityId: ctx.project.id }],
    message: input.task,
    phase: "pre-response",
    agentName: input.agentName,
  });

  // Always include the "where did we leave off?" rollup in the handshake
  // brief (attend gates it behind isLongGap; the handshake does not — see the
  // field comment above). Surfaced only when there is real activity to report.
  const effectiveProjectIds = await getEffectiveProjectIds(ctx.project.id);
  const rollup = await getProjectState(effectiveProjectIds);

  return {
    agent: { id: ctx.agent.id, name: ctx.agent.name },
    session: { id: ctx.session.id },
    project: { id: ctx.project.id, source: ctx.project.source },
    objective: input.task ?? null,
    rules: brief.rules,
    facts: brief.facts,
    checkpoint: brief.checkpoint,
    projectState: rollup.hasActivity ? rollup : null,
    nextDue:
      "iranti_attend(phase='pre-response') due at the first user turn; " +
      "iranti_attend(phase='post-response') due after each response",
  };
}
