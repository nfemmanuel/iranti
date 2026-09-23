/**
 * Configures a bound project for Cursor integration with iranti.
 *
 * Writes three project-local Cursor files:
 *   - .cursor/mcp.json          registers `iranti mcp` over stdio, pinned to the project binding
 *   - .cursor/rules/iranti.mdc  always-applied rule carrying the attend/write/checkpoint protocol
 *   - .cursor/hooks.json        sessionStart hook that injects the Iranti memory brief
 *
 * Cursor's sessionStart hook is the only agent hook that can add context
 * (`additional_context`); beforeSubmitPrompt can only allow or block. So memory
 * injection is deterministic at the start of each chat, and per-turn attend is
 * instruction-driven through the rule.
 *
 * Run: `iranti cursor-setup [--project-env <path>]` from a bound project.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

type SetupOptions = {
    name: string;
    agent: string;
    source: string;
    provider?: string;
    projectEnv?: string;
    useLocalScript: boolean;
    withHook: boolean;
};

export type FileResult = {
    filePath: string;
    status: 'created' | 'updated' | 'unchanged';
};

type Launch = { command: string; args: string[] };

const HOST_LABEL = 'cursor';
const RULE_FILE_NAME = 'iranti.mdc';
const HOOK_MARKER = 'cursor-hook';

function parseArgs(argv: string[]): SetupOptions {
    const options: SetupOptions = {
        name: 'iranti',
        agent: 'cursor_agent',
        source: 'Cursor',
        useLocalScript: false,
        withHook: true,
    };

    for (let index = 0; index < argv.length; index += 1) {
        const token = argv[index];
        const next = argv[index + 1];
        switch (token) {
            case '--name':
                if (!next) throw new Error('--name requires a value.');
                options.name = next.trim();
                index += 1;
                break;
            case '--agent':
                if (!next) throw new Error('--agent requires a value.');
                options.agent = next.trim();
                index += 1;
                break;
            case '--source':
                if (!next) throw new Error('--source requires a value.');
                options.source = next.trim();
                index += 1;
                break;
            case '--provider':
                if (!next) throw new Error('--provider requires a value.');
                options.provider = next.trim();
                index += 1;
                break;
            case '--project-env':
                if (!next) throw new Error('--project-env requires a value.');
                options.projectEnv = next.trim();
                index += 1;
                break;
            case '--local-script':
                options.useLocalScript = true;
                break;
            case '--no-hook':
                options.withHook = false;
                break;
            case '--help':
            case '-h':
                printHelp();
                process.exit(0);
                break;
            default:
                throw new Error(`Unknown argument: ${token}`);
        }
    }

    return options;
}

function printHelp(): void {
    console.log([
        'Configure Cursor to use the local Iranti MCP server for this project.',
        '',
        'Usage:',
        '  iranti cursor-setup [--project-env path] [--agent cursor_agent] [--source Cursor] [--provider openai] [--local-script] [--no-hook]',
        '',
        'Writes (merging with anything already there):',
        '  .cursor/mcp.json           `iranti` stdio server pinned to this project binding',
        '  .cursor/rules/iranti.mdc   always-applied rule with the attend/write/checkpoint protocol',
        '  .cursor/hooks.json         sessionStart hook that injects the Iranti memory brief (skip with --no-hook)',
        '',
        'Notes:',
        '  - Needs a project binding (.env.iranti). Run `iranti project init` first.',
        '  - Does not store DATABASE_URL in Cursor config; `iranti mcp` loads the binding at runtime.',
        '  - Use --local-script to point Cursor at this repo build (node dist/scripts/...) instead of the installed `iranti` command.',
        '  - After running, reload Cursor and enable the `iranti` server under Settings > MCP if it is not already on.',
    ].join('\n'));
}

function findClosestAncestorFile(startDir: string, fileName: string): string | undefined {
    let current = path.resolve(startDir);
    while (true) {
        const candidate = path.join(current, fileName);
        if (fs.existsSync(candidate)) return candidate;
        const parent = path.dirname(current);
        if (parent === current) return undefined;
        current = parent;
    }
}

function resolveProjectEnv(options: SetupOptions): string {
    const explicit = options.projectEnv?.trim();
    if (explicit) {
        const resolved = path.resolve(explicit);
        if (!fs.existsSync(resolved)) {
            throw new Error(`Project env file not found: ${resolved}`);
        }
        return resolved;
    }
    const found = findClosestAncestorFile(process.cwd(), '.env.iranti');
    if (!found) {
        throw new Error('No .env.iranti found from the current directory. Run `iranti project init . --instance <name>` first, or pass --project-env.');
    }
    return found;
}

function findPackageRoot(startDir: string): string {
    let dir = startDir;
    for (let i = 0; i < 6; i += 1) {
        if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
        const parent = path.dirname(dir);
        if (parent === dir) break;
        dir = parent;
    }
    return path.resolve(startDir, '..');
}

/**
 * Probe the `iranti` that Cursor will actually run: the one on PATH, through a
 * shell. (`spawnSyncResolved('iranti')` on Windows runs the package executing
 * this script, so from a repo build it would only ever answer about itself.)
 * Probe `cursor-hook`, not just `mcp`: an older global install (<= 0.4.1) has
 * `iranti mcp` but no `cursor-hook`, and a hook command that does not exist
 * would silently disable memory injection.
 */
function canUseInstalledIranti(cwd: string): boolean {
    const result = spawnSync(`iranti ${HOOK_MARKER} --help`, {
        cwd,
        shell: true,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 30_000,
    });
    return !result.error && result.status === 0 && result.stdout.includes('Cursor');
}

/**
 * Hook commands are run through a shell, and which shell Cursor uses on
 * Windows is not documented. Backslash paths break under POSIX shells
 * (`C:\Users` becomes `C:Users`), so use forward slashes, which Node, cmd,
 * PowerShell, and bash all accept.
 */
export function toShellArg(value: string): string {
    const slashed = /^[A-Za-z]:\\/.test(value) ? value.replace(/\\/g, '/') : value;
    return /[\s"]/.test(slashed) ? `"${slashed.replace(/"/g, '\\"')}"` : slashed;
}

export function resolveLaunchers(useInstalled: boolean, distScriptsDir: string): { mcp: Launch; hook: Launch } {
    if (useInstalled) {
        return {
            mcp: { command: 'iranti', args: ['mcp'] },
            hook: { command: 'iranti', args: [HOOK_MARKER, '--event', 'sessionStart'] },
        };
    }
    return {
        mcp: { command: 'node', args: [path.join(distScriptsDir, 'iranti-mcp.js')] },
        hook: { command: 'node', args: [path.join(distScriptsDir, 'cursor-memory-hook.js'), '--event', 'sessionStart'] },
    };
}

function readJsonObject(filePath: string, label: string): Record<string, unknown> {
    let parsed: unknown;
    try {
        parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
        throw new Error(`Existing ${label} is not valid JSON: ${filePath}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`Existing ${label} must contain a JSON object: ${filePath}`);
    }
    return parsed as Record<string, unknown>;
}

function writeIfChanged(filePath: string, content: string): FileResult {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    if (!fs.existsSync(filePath)) {
        fs.writeFileSync(filePath, content, 'utf8');
        return { filePath, status: 'created' };
    }
    if (fs.readFileSync(filePath, 'utf8') === content) {
        return { filePath, status: 'unchanged' };
    }
    fs.writeFileSync(filePath, content, 'utf8');
    return { filePath, status: 'updated' };
}

function asObject(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function writeCursorMcpFile(projectDir: string, projectEnv: string, options: SetupOptions, launch: Launch): FileResult {
    const mcpFile = path.join(projectDir, '.cursor', 'mcp.json');
    const env: Record<string, string> = {
        IRANTI_PROJECT_ENV: projectEnv,
        IRANTI_MCP_DEFAULT_AGENT: options.agent,
        IRANTI_MCP_DEFAULT_SOURCE: options.source,
        IRANTI_MCP_HOST: HOST_LABEL,
    };
    if (options.provider) env.LLM_PROVIDER = options.provider;
    const server = { type: 'stdio', command: launch.command, args: launch.args, env };

    const existing = fs.existsSync(mcpFile) ? readJsonObject(mcpFile, '.cursor/mcp.json') : {};
    const next = {
        ...existing,
        mcpServers: { ...asObject(existing.mcpServers), [options.name]: server },
    };
    return writeIfChanged(mcpFile, `${JSON.stringify(next, null, 2)}\n`);
}

export function buildCursorRule(): string {
    return [
        '---',
        'description: Iranti shared memory protocol',
        'alwaysApply: true',
        '---',
        '',
        '# Iranti',
        '',
        'This project uses Iranti (MCP server `iranti`) as shared memory across chats and across coding agents (Cursor, Claude Code, Codex, Copilot).',
        '',
        '**Chat start:** An `[Iranti Session Memory]` block may already be in context from the sessionStart hook. Use those facts first. Then call `iranti_handshake` with the current task before your first reply.',
        '',
        '**Every turn:**',
        '1. Call `iranti_attend` with `phase: "pre-response"` before replying.',
        '2. When the user asks about prior work, decisions, preferences, or anything "we" did before, call `iranti_search` (or `iranti_query` for a known entity/key) BEFORE reading code or saying you do not know. An empty attend result does not mean the fact is absent.',
        '3. Call `iranti_write` when you confirm a durable fact: a decision, a preference, a finding, a file change (include path, what changed, why). Use a specific entity such as `project/<name>` or `project/<name>/file/<file>`.',
        '4. Call `iranti_attend` with `phase: "post-response"` after replying.',
        '',
        '**Checkpoint:** call `iranti_checkpoint` when finishing a task or pausing, with current step, next step, and open risks.',
        '',
    ].join('\n');
}

export function writeCursorRuleFile(projectDir: string): FileResult {
    return writeIfChanged(path.join(projectDir, '.cursor', 'rules', RULE_FILE_NAME), buildCursorRule());
}

/**
 * Merge the Iranti sessionStart hook into .cursor/hooks.json, keeping every
 * other hook (including other sessionStart entries) intact. A previous Iranti
 * entry is recognised by the hook command and replaced in place.
 */
export function writeCursorHooksFile(projectDir: string, launch: Launch): FileResult {
    const hooksFile = path.join(projectDir, '.cursor', 'hooks.json');
    const hookEntry = {
        command: [launch.command, ...launch.args].map(toShellArg).join(' '),
        timeout: 30,
    };

    const existing = fs.existsSync(hooksFile) ? readJsonObject(hooksFile, '.cursor/hooks.json') : {};
    const hooks = asObject(existing.hooks);
    const current = Array.isArray(hooks.sessionStart) ? hooks.sessionStart as unknown[] : [];
    const isIranti = (entry: unknown): boolean => {
        const command = asObject(entry).command;
        return typeof command === 'string' && (command.includes(HOOK_MARKER) || command.includes('cursor-memory-hook'));
    };
    const others = current.filter((entry) => !isIranti(entry));
    const next = {
        ...existing,
        version: typeof existing.version === 'number' ? existing.version : 1,
        hooks: { ...hooks, sessionStart: [...others, hookEntry] },
    };
    return writeIfChanged(hooksFile, `${JSON.stringify(next, null, 2)}\n`);
}

async function main(): Promise<void> {
    const options = parseArgs(process.argv.slice(2));
    const projectEnv = resolveProjectEnv(options);
    const projectDir = path.dirname(projectEnv);
    const distScriptsDir = path.join(findPackageRoot(__dirname), 'dist', 'scripts');

    const useInstalled = !options.useLocalScript && canUseInstalledIranti(projectDir);
    if (!useInstalled) {
        for (const script of ['iranti-mcp.js', 'cursor-memory-hook.js']) {
            const built = path.join(distScriptsDir, script);
            if (!fs.existsSync(built)) {
                throw new Error(`Missing build artifact: ${built}. Run "npm run build" first, or install iranti globally and rerun without --local-script.`);
            }
        }
    }
    const launch = resolveLaunchers(useInstalled, distScriptsDir);
    if (options.agent !== 'cursor_agent') {
        launch.hook.args.push('--agent', options.agent);
    }

    const results: Array<[string, FileResult]> = [
        ['.cursor/mcp.json', writeCursorMcpFile(projectDir, projectEnv, options, launch.mcp)],
        [`.cursor/rules/${RULE_FILE_NAME}`, writeCursorRuleFile(projectDir)],
    ];
    if (options.withHook) {
        results.push(['.cursor/hooks.json', writeCursorHooksFile(projectDir, launch.hook)]);
    }

    console.log(`Cursor setup for ${projectDir}`);
    console.log(`Project binding: ${projectEnv}`);
    console.log(`Launch target: ${useInstalled ? 'installed CLI (`iranti mcp`)' : `repo build (${distScriptsDir})`}`);
    for (const [label, result] of results) {
        console.log(`  ${label}: ${result.status}`);
    }
    console.log('');
    console.log('Next: reload Cursor, open Settings > MCP and confirm `iranti` is enabled with its tools listed.');
}

if (require.main === module) {
    main().catch((error) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
    });
}
