/**
 * Cursor hook helper for iranti auto-memory.
 *
 * Wired by `iranti cursor-setup` into `.cursor/hooks.json` as a `sessionStart`
 * hook. Cursor's `sessionStart` is the only agent hook whose output is added to
 * the conversation's initial system context (`additional_context`);
 * `beforeSubmitPrompt` can only allow or block a prompt. So the deterministic
 * injection point in Cursor is the start of each new chat, and per-turn attend
 * stays instruction-driven via `.cursor/rules/iranti.mdc`.
 *
 * Because that is the only injection point, the brief carries the project's
 * most recently updated facts (from IRANTI_MEMORY_ENTITY) plus any
 * non-bookkeeping handshake facts. Fails open: any error emits `{}` and exits 0 so a broken binding never blocks
 * the user's chat.
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { createFirstPartyIranti } from '../src/lib/createFirstPartyIranti';
import { loadRuntimeEnv } from '../src/lib/runtimeEnv';
import { flushStaffEventEmitter } from '../src/lib/staffEventRegistry';
import { disconnectDb, getDb } from '../src/library/client';
import { getProjectMemoryEntity } from '../src/lib/autoRemember';
import { formatStructuredFactBlock } from '../src/lib/hostMemoryFormatting';

type CursorHookEvent = 'sessionStart';
type CursorHookPayload = Record<string, unknown>;

export type BriefFact = {
    entity: string;
    key: string;
    summary: string;
    confidence: number;
    source: string;
};

const DEFAULT_AGENT_ID = 'cursor_agent';

function getMaxFacts(): number {
    const raw = Number(process.env.IRANTI_CURSOR_MAX_FACTS ?? 8);
    if (!Number.isFinite(raw) || raw < 1) return 8;
    return Math.min(20, Math.trunc(raw));
}

function printHelp(): void {
    console.log([
        'Cursor -> Iranti hook helper',
        '',
        'Usage:',
        '  iranti cursor-hook --event sessionStart [--project-env <path>]',
        '',
        'Reads Cursor hook JSON from stdin and prints {"additional_context": "..."} on stdout.',
        'Always exits 0; on failure it prints {} so the chat is never blocked.',
    ].join('\n'));
}

function parseArgs(argv: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (let i = 0; i < argv.length; i += 1) {
        const token = argv[i];
        if (!token.startsWith('--')) continue;
        const key = token.slice(2);
        const next = argv[i + 1];
        if (!next || next.startsWith('--')) {
            out[key] = 'true';
            continue;
        }
        out[key] = next;
        i += 1;
    }
    return out;
}

async function readStdin(): Promise<string> {
    if (process.stdin.isTTY) return '';
    return new Promise((resolve) => {
        let out = '';
        process.stdin.setEncoding('utf8');
        process.stdin.on('data', (chunk) => { out += chunk; });
        process.stdin.on('end', () => resolve(out));
        process.stdin.resume();
    });
}

function parsePayload(raw: string): CursorHookPayload {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
        const parsed = JSON.parse(trimmed) as unknown;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as CursorHookPayload : {};
    } catch {
        return {};
    }
}

/**
 * Cursor does not send `cwd`. Project hooks run from the project root, and
 * Cursor exposes CURSOR_PROJECT_DIR plus `workspace_roots` in the payload.
 */
export function resolveCursorProjectDir(payload: CursorHookPayload, env: NodeJS.ProcessEnv = process.env): string {
    const fromEnv = env.CURSOR_PROJECT_DIR?.trim();
    if (fromEnv) return fromEnv;
    const roots = payload.workspace_roots;
    if (Array.isArray(roots)) {
        const first = roots.find((root): root is string => typeof root === 'string' && root.trim().length > 0);
        if (first) return first.trim();
    }
    return process.cwd();
}

/**
 * The shared brief names tools the way Claude Code does (`mcp__iranti__iranti_attend`).
 * Cursor lists MCP tools by their plain names, so strip the prefix.
 */
export function toCursorToolNames(text: string): string {
    return text.replace(/mcp__iranti__/g, '');
}

/**
 * Handshake working memory is agent-centric: it includes bookkeeping rows
 * (agent/<id>/profile, system/session_ledger/...) that tell the model nothing
 * about the project. Keep only real knowledge entities.
 */
export function workingMemoryToBriefFacts(entries: unknown[]): BriefFact[] {
    return entries.flatMap((raw) => {
        const entry = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
        const entityKey = typeof entry.entityKey === 'string' ? entry.entityKey.trim() : '';
        const summary = typeof entry.summary === 'string' ? entry.summary.trim() : '';
        const segments = entityKey.split('/');
        if (!summary || segments.length < 3) return [];
        if (segments[0] === 'agent' || segments[0] === 'system') return [];
        return [{
            entity: `${segments[0]}/${segments[1]}`,
            key: segments.slice(2).join('/'),
            summary,
            confidence: typeof entry.confidence === 'number' ? entry.confidence : 0,
            source: typeof entry.source === 'string' ? entry.source : 'attendant',
        }];
    });
}

/**
 * Cursor has no per-prompt injection, so the chat-start brief has to carry the
 * project's own memory. Most recently updated facts first.
 */
async function loadRecentProjectFacts(entity: string, limit: number): Promise<BriefFact[]> {
    const slash = entity.indexOf('/');
    if (slash <= 0) return [];
    const entityType = entity.slice(0, slash);
    const entityId = entity.slice(slash + 1);
    const rows = await getDb().knowledgeEntry.findMany({
        where: { entityType, entityId, isProtected: false },
        orderBy: { updatedAt: 'desc' },
        take: limit,
    });
    return rows.map((row) => ({
        entity,
        key: row.key,
        summary: row.valueSummary,
        confidence: row.confidence,
        source: row.source,
    }));
}

export function mergeBriefFacts(primary: BriefFact[], secondary: BriefFact[], limit: number): BriefFact[] {
    const seen = new Set<string>();
    const out: BriefFact[] = [];
    for (const fact of [...primary, ...secondary]) {
        const identity = `${fact.entity}/${fact.key}`;
        if (seen.has(identity)) continue;
        seen.add(identity);
        out.push(fact);
        if (out.length >= limit) break;
    }
    return out;
}

export function formatCursorSessionContext(facts: BriefFact[], projectName: string, projectEntity?: string): string {
    const lines = [
        '[Iranti Session Memory]',
        `Project: ${projectName}${projectEntity ? ` (memory entity: ${projectEntity})` : ''}`,
        'This block was injected by the Iranti sessionStart hook. It is shared memory from earlier chats and other coding agents.',
        'Prefer these facts before re-inferring project state. For anything not listed, call iranti_search or iranti_query before saying you do not know.',
        'Follow the Iranti rule: iranti_handshake before the first reply, iranti_attend before and after each reply, iranti_write for durable findings.',
    ];
    const block = formatStructuredFactBlock(
        facts.map((fact) => ({ ...fact, entityKey: `${fact.entity}/${fact.key}` })),
        {
            title: 'Iranti Session Facts',
            introLines: ['Fact IDs are stable only within this block.'],
        },
    );
    lines.push(block || '(No facts stored for this project yet.)');
    return lines.join('\n');
}

function emit(output: Record<string, unknown>): void {
    // Synchronous write to fd 1 avoids the Windows libuv assertion on exit
    // while an async stdout write is still pending (same as the Claude hook).
    fs.writeSync(1, `${JSON.stringify(output)}\n`);
}

async function main(): Promise<void> {
    if (process.argv.includes('--help') || process.argv.includes('-h')) {
        printHelp();
        return;
    }

    const args = parseArgs(process.argv.slice(2));
    const event = (args.event ?? 'sessionStart') as CursorHookEvent;
    if (event !== 'sessionStart') {
        throw new Error('--event must be sessionStart');
    }

    const payload = parsePayload(await readStdin());
    const projectDir = resolveCursorProjectDir(payload);
    loadRuntimeEnv({
        payloadCwd: projectDir,
        projectEnvFile: args['project-env'],
        instanceEnvFile: args['instance-env'],
        explicitEnvFile: args['env-file'],
    });

    const connectionString = process.env.DATABASE_URL?.trim();
    if (!connectionString) {
        throw new Error(`No Iranti binding found for ${projectDir} (DATABASE_URL unresolved). Run \`iranti project init\` and \`iranti cursor-setup\` there.`);
    }

    // Cursor gets its own agent id so it never relabels the binding's shared
    // agent (e.g. the Claude Code agent). Facts are shared across agents anyway.
    const agent = args.agent?.trim() || process.env.IRANTI_CURSOR_AGENT_ID?.trim() || DEFAULT_AGENT_ID;
    const projectName = path.basename(projectDir) || 'project';
    const projectEntity = getProjectMemoryEntity();
    const maxFacts = getMaxFacts();

    const iranti = createFirstPartyIranti({
        connectionString,
        llmProvider: process.env.LLM_PROVIDER,
        sessionLedgerSource: 'cursor_hook',
        sessionLedgerHost: 'cursor',
    });
    try {
        await iranti.registerAgent({
            agentId: agent,
            name: 'Cursor Agent',
            description: 'Cursor agent (sessionStart memory hook + MCP)',
            capabilities: ['working_memory', 'memory_injection'],
            model: typeof payload.model === 'string' && payload.model ? payload.model : 'cursor',
        });
        const brief = await iranti.handshake({
            agent,
            task: `Cursor session for ${projectName}`,
            recentMessages: [],
        });
        const projectFacts = projectEntity ? await loadRecentProjectFacts(projectEntity, maxFacts) : [];
        const facts = mergeBriefFacts(
            projectFacts,
            workingMemoryToBriefFacts(brief.workingMemory as unknown[]),
            maxFacts,
        );
        const context = formatCursorSessionContext(facts, projectName, projectEntity);
        emit({ additional_context: toCursorToolNames(context) });
    } finally {
        await flushStaffEventEmitter().catch(() => undefined);
        await disconnectDb().catch(() => undefined);
    }
}

if (require.main === module) {
    main()
        .then(() => process.exit(0))
        .catch(async (error) => {
            await disconnectDb().catch(() => undefined);
            console.error('[cursor-memory-hook]', error instanceof Error ? error.message : String(error));
            emit({});
            process.exit(0);
        });
}
