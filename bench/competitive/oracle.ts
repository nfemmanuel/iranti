// BENCH-1 — ORACLE-CEILING harness.
//
// Answers the question: "if retrieval were PERFECT, what would iranti's recall
// score be?" — i.e. is the remaining gap to 100% a RETRIEVAL problem (fixable
// by a better chunk/rerank ladder) or a READING/REASONING problem (needs
// aggregation, which better retrieval cannot touch)?
//
// It measures LongMemEval's own "oracle-session" upper bound: instead of asking
// a memory system to FIND the relevant sessions, it hands the shared reader the
// EXACT gold sessions the dataset marks as answer-bearing (EvalCase.goldContext,
// = answer_session_ids mapped to their rendered text). Everything downstream is
// byte-identical to the competitive runner: the SAME reader (reader.ts,
// claude-sonnet-5, LongMemEval's own direct-answer prompt) and the SAME judge
// (judge.ts, track-H strict, LongMemEval's own anscheck prompt). So the number
// this prints is directly comparable to the recall rows — the ONLY thing that
// changed is that retrieval is now perfect by construction.
//
// It runs NO adapter, NO MCP server, NO ingestion, NO embedder — there is
// nothing to retrieve from. That also makes it cheap: reader+judge only
// (2 frontier calls per case), no local-LLM extraction.
//
// Determinism + resumability mirror the runner: temp-0 reader/judge, a single
// append-only per-question ledger so an interrupted run never re-spends.

import { config as loadDotenv } from "dotenv";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { JudgeConfig, QuestionResult, ReaderConfig, ResultRow } from "./types.js";
import { loadLongMemEvalS } from "./datasets/longmemeval-s.js";
import { composeAnswer, READER_PROMPT_REF } from "./reader.js";
import { judge } from "./judge.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

// Same gitignored temp key the runner uses for reader+judge. Never logged.
loadDotenv({ path: path.join(REPO_ROOT, "bench", ".env") });

// ---------------------------------------------------------------------------
// Config — env-driven, defaulted to EXACTLY match the recall runs this ceiling
// is meant to bound (claude-sonnet-5 reader+judge, track-H strict, n=24 sample).
// ---------------------------------------------------------------------------

const RESULTS_DIR = process.env["BENCH_OUT_DIR"]
  ? path.resolve(process.env["BENCH_OUT_DIR"])
  : path.join(__dirname, "results-oracle");

const READER_MODEL = process.env["BENCH_READER_MODEL"] ?? "claude-sonnet-5";
const JUDGE_MODEL = process.env["BENCH_JUDGE_MODEL"] ?? "claude-sonnet-5";
// Default 24 = the exact deterministic stratified sample the recall runs used,
// so the ceiling bounds the SAME questions. Override with BENCH_LIMIT for other
// scales; 0 = full-500.
const LIMIT = Number(process.env["BENCH_LIMIT"] ?? "24") || undefined;

const READER_CONFIG: ReaderConfig = {
  readerModel: READER_MODEL,
  promptRef: READER_PROMPT_REF,
};

// Track H strict — the number we actually trust, same as the recall runs.
const JUDGE_CONFIG: JudgeConfig = {
  judgeModel: JUDGE_MODEL,
  promptRef: "longmemeval/src/evaluation/evaluate_qa.py::get_anscheck_prompt@main",
  variant: "strict",
};

const SYSTEM_NAME = "oracle-ceiling";

// ---------------------------------------------------------------------------
// Per-question ledger — append-only, resumable (mirrors runner.ts).
// ---------------------------------------------------------------------------

interface OracleLedger {
  system: string;
  dataset: "longmemeval-s";
  track: "H";
  readerModel: string;
  readerPromptRef: string;
  judgeModel: string;
  judgePromptRef: string;
  // Per-question, enriched with category so we can see WHICH question types the
  // oracle rescues vs which stay broken even with perfect retrieval.
  questions: Array<QuestionResult & { category: string; goldSessions: number }>;
}

const LEDGER_PATH = path.join(RESULTS_DIR, "oracle-ledger.json");

function loadLedger(): OracleLedger {
  if (existsSync(LEDGER_PATH)) return JSON.parse(readFileSync(LEDGER_PATH, "utf-8")) as OracleLedger;
  return {
    system: SYSTEM_NAME,
    dataset: "longmemeval-s",
    track: "H",
    readerModel: READER_MODEL,
    readerPromptRef: READER_CONFIG.promptRef,
    judgeModel: JUDGE_MODEL,
    judgePromptRef: JUDGE_CONFIG.promptRef,
    questions: [],
  };
}

function saveLedger(ledger: OracleLedger): void {
  mkdirSync(RESULTS_DIR, { recursive: true });
  writeFileSync(LEDGER_PATH, JSON.stringify(ledger, null, 2) + "\n");
}

// ---------------------------------------------------------------------------
// Summary derivation — ResultRow (same shape as runner's summary.json rows) +
// a per-category breakdown so the ceiling is interpretable, not just a scalar.
// ---------------------------------------------------------------------------

function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
}

function toResultRow(ledger: OracleLedger): ResultRow {
  const agg = mean(ledger.questions.map((q) => q.score));
  return {
    system: ledger.system,
    dataset: ledger.dataset,
    track: ledger.track,
    runs: 1,
    scores: [agg],
    mean: agg,
    variance: 0, // deterministic, single run
    readerModel: ledger.readerModel,
    readerPromptRef: ledger.readerPromptRef,
    judgeModel: ledger.judgeModel,
    judgePromptRef: ledger.judgePromptRef,
    timestamp: new Date().toISOString(),
  };
}

function categoryBreakdown(ledger: OracleLedger): Record<string, { correct: number; total: number; pct: number }> {
  const out: Record<string, { correct: number; total: number; pct: number }> = {};
  for (const q of ledger.questions) {
    const b = out[q.category] ?? { correct: 0, total: 0, pct: 0 };
    b.total++;
    if (q.score >= 1) b.correct++;
    out[q.category] = b;
  }
  for (const k of Object.keys(out)) out[k]!.pct = out[k]!.total ? out[k]!.correct / out[k]!.total : NaN;
  return out;
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  console.log("ORACLE-CEILING — perfect-retrieval upper bound (LongMemEval oracle-session)");
  console.log(`  dataset:  longmemeval-s${LIMIT ? ` (limit ${LIMIT})` : " (full)"}`);
  console.log(`  track:    H (strict)`);
  console.log(`  reader:   ${READER_MODEL}   judge: ${JUDGE_MODEL}`);
  console.log(`  out:      ${RESULTS_DIR}`);

  const dataset = await loadLongMemEvalS({ limit: LIMIT });
  console.log(`Loaded ${dataset.cases.length} cases.\n`);

  const ledger = loadLedger();
  const done = new Set(ledger.questions.map((q) => q.questionId));

  let n = 0;
  for (const c of dataset.cases) {
    n++;
    if (done.has(c.id)) continue;

    // PERFECT retrieval: hand the reader exactly the gold sessions. No topK
    // truncation — the whole point is that retrieval left nothing on the table.
    const retrieved = c.goldContext ?? [];
    const answer = await composeAnswer(c.question, retrieved, READER_CONFIG);
    const verdict = await judge(
      { question: c.question, gold: c.gold, answer, category: c.category, isAbstention: c.isAbstention },
      JUDGE_CONFIG,
    );

    ledger.questions.push({
      questionId: c.id,
      score: verdict.score,
      composedAnswer: answer,
      goldAnswer: c.gold,
      abstained: c.isAbstention,
      category: c.category,
      goldSessions: retrieved.length,
    });
    saveLedger(ledger); // persist every question — a kill loses at most one
    console.log(
      `  [${n}/${dataset.cases.length}] ${c.id} (${c.category}${c.isAbstention ? ",abs" : ""}) gold=${retrieved.length} -> ${verdict.score >= 1 ? "CORRECT" : "wrong"}`,
    );
  }

  const row = toResultRow(ledger);
  const breakdown = categoryBreakdown(ledger);

  mkdirSync(RESULTS_DIR, { recursive: true });
  writeFileSync(path.join(RESULTS_DIR, "summary.json"), JSON.stringify([row], null, 2) + "\n");

  const lines: string[] = [];
  lines.push(`# Oracle ceiling (perfect retrieval) — longmemeval-s track H, n=${ledger.questions.length}`);
  lines.push("");
  lines.push(`**Overall: ${(row.mean * 100).toFixed(1)}%** (${ledger.questions.filter((q) => q.score >= 1).length}/${ledger.questions.length})`);
  lines.push("");
  lines.push("| category | correct | total | pct |");
  lines.push("|---|---|---|---|");
  for (const cat of Object.keys(breakdown).sort()) {
    const b = breakdown[cat]!;
    lines.push(`| ${cat} | ${b.correct} | ${b.total} | ${(b.pct * 100).toFixed(0)}% |`);
  }
  const md = lines.join("\n") + "\n";
  writeFileSync(path.join(RESULTS_DIR, "summary.md"), md);

  console.log("\n" + md);
  console.log(`Wrote oracle ceiling to ${RESULTS_DIR}`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
