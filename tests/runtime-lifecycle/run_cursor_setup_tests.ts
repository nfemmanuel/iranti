import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
    buildCursorRule,
    resolveLaunchers,
    toShellArg,
    writeCursorHooksFile,
    writeCursorMcpFile,
    writeCursorRuleFile,
} from '../../scripts/cursor-setup';
import {
    formatCursorSessionContext,
    mergeBriefFacts,
    resolveCursorProjectDir,
    toCursorToolNames,
    workingMemoryToBriefFacts,
    type BriefFact,
} from '../../scripts/cursor-memory-hook';

const setupOptions = {
    name: 'iranti',
    agent: 'cursor_agent',
    source: 'Cursor',
    useLocalScript: false,
    withHook: true,
};

function makeProject(root: string, name: string): { dir: string; env: string } {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true });
    const env = path.join(dir, '.env.iranti');
    fs.writeFileSync(env, 'IRANTI_URL=http://localhost:3500\nIRANTI_API_KEY=test\n', 'utf8');
    return { dir, env };
}

function readJson(filePath: string): any {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

// ── cursor-setup: file writers ───────────────────────────────────────

function testFreshProjectGetsAllThreeFiles(root: string): void {
    const { dir, env } = makeProject(root, 'fresh');
    const launch = resolveLaunchers(true, '/unused');

    assert.strictEqual(writeCursorMcpFile(dir, env, setupOptions, launch.mcp).status, 'created');
    assert.strictEqual(writeCursorRuleFile(dir).status, 'created');
    assert.strictEqual(writeCursorHooksFile(dir, launch.hook).status, 'created');

    const mcp = readJson(path.join(dir, '.cursor', 'mcp.json'));
    assert.deepStrictEqual(mcp.mcpServers.iranti.command, 'iranti');
    assert.deepStrictEqual(mcp.mcpServers.iranti.args, ['mcp']);
    assert.strictEqual(mcp.mcpServers.iranti.type, 'stdio');
    assert.strictEqual(mcp.mcpServers.iranti.env.IRANTI_PROJECT_ENV, env, 'mcp entry should pin the project binding');
    assert.strictEqual(mcp.mcpServers.iranti.env.IRANTI_MCP_HOST, 'cursor');
    assert.strictEqual(mcp.mcpServers.iranti.env.IRANTI_MCP_DEFAULT_AGENT, 'cursor_agent');
    assert.ok(!('DATABASE_URL' in mcp.mcpServers.iranti.env), 'mcp entry must not store DATABASE_URL');

    const rule = fs.readFileSync(path.join(dir, '.cursor', 'rules', 'iranti.mdc'), 'utf8');
    assert.match(rule, /^---\ndescription: .+\nalwaysApply: true\n---\n/, 'rule needs MDC frontmatter with alwaysApply');
    assert.match(rule, /iranti_handshake/);
    assert.match(rule, /iranti_attend/);
    assert.match(rule, /iranti_search/);
    assert.ok(!rule.includes('mcp__iranti__'), 'Cursor lists tools by plain name, so the rule should not use Claude-style prefixes');

    const hooks = readJson(path.join(dir, '.cursor', 'hooks.json'));
    assert.strictEqual(hooks.version, 1);
    assert.strictEqual(hooks.hooks.sessionStart.length, 1);
    assert.strictEqual(hooks.hooks.sessionStart[0].command, 'iranti cursor-hook --event sessionStart');
    assert.ok(!('beforeSubmitPrompt' in hooks.hooks), 'beforeSubmitPrompt cannot inject context in Cursor, so it should not be used');
}

function testRerunIsIdempotent(root: string): void {
    const { dir, env } = makeProject(root, 'rerun');
    const launch = resolveLaunchers(true, '/unused');
    writeCursorMcpFile(dir, env, setupOptions, launch.mcp);
    writeCursorRuleFile(dir);
    writeCursorHooksFile(dir, launch.hook);

    assert.strictEqual(writeCursorMcpFile(dir, env, setupOptions, launch.mcp).status, 'unchanged');
    assert.strictEqual(writeCursorRuleFile(dir).status, 'unchanged');
    assert.strictEqual(writeCursorHooksFile(dir, launch.hook).status, 'unchanged');
}

function testMergesWithExistingCursorConfig(root: string): void {
    const { dir, env } = makeProject(root, 'existing');
    const cursorDir = path.join(dir, '.cursor');
    fs.mkdirSync(cursorDir, { recursive: true });
    fs.writeFileSync(path.join(cursorDir, 'mcp.json'), JSON.stringify({
        mcpServers: { github: { command: 'gh-mcp', args: [] } },
        extraTopLevel: true,
    }), 'utf8');
    fs.writeFileSync(path.join(cursorDir, 'hooks.json'), JSON.stringify({
        version: 1,
        hooks: {
            sessionStart: [{ command: './my-own-start.sh' }],
            afterFileEdit: [{ command: './format.sh' }],
        },
    }), 'utf8');

    const launch = resolveLaunchers(true, '/unused');
    assert.strictEqual(writeCursorMcpFile(dir, env, setupOptions, launch.mcp).status, 'updated');
    assert.strictEqual(writeCursorHooksFile(dir, launch.hook).status, 'updated');

    const mcp = readJson(path.join(cursorDir, 'mcp.json'));
    assert.deepStrictEqual(mcp.mcpServers.github, { command: 'gh-mcp', args: [] }, 'other MCP servers must survive');
    assert.strictEqual(mcp.extraTopLevel, true, 'unknown top-level keys must survive');
    assert.ok(mcp.mcpServers.iranti);

    const hooks = readJson(path.join(cursorDir, 'hooks.json'));
    assert.deepStrictEqual(hooks.hooks.afterFileEdit, [{ command: './format.sh' }], 'other hook events must survive');
    assert.strictEqual(hooks.hooks.sessionStart.length, 2, 'user sessionStart hook plus iranti hook');
    assert.strictEqual(hooks.hooks.sessionStart[0].command, './my-own-start.sh');
}

function testSwitchingLaunchTargetReplacesIrantiHookInPlace(root: string): void {
    const { dir } = makeProject(root, 'switch');
    writeCursorHooksFile(dir, resolveLaunchers(true, '/unused').hook);
    const distDir = path.join('C:\\', 'Program Files', 'iranti', 'dist', 'scripts');
    assert.strictEqual(writeCursorHooksFile(dir, resolveLaunchers(false, distDir).hook).status, 'updated');

    const hooks = readJson(path.join(dir, '.cursor', 'hooks.json'));
    assert.strictEqual(hooks.hooks.sessionStart.length, 1, 'old iranti hook must be replaced, not duplicated');
    assert.match(hooks.hooks.sessionStart[0].command, /cursor-memory-hook\.js/);
}

function testInvalidExistingJsonIsRefusedNotClobbered(root: string): void {
    const { dir, env } = makeProject(root, 'invalid');
    const mcpFile = path.join(dir, '.cursor', 'mcp.json');
    fs.mkdirSync(path.dirname(mcpFile), { recursive: true });
    fs.writeFileSync(mcpFile, '{ not json', 'utf8');

    assert.throws(
        () => writeCursorMcpFile(dir, env, setupOptions, resolveLaunchers(true, '/unused').mcp),
        /not valid JSON/,
    );
    assert.strictEqual(fs.readFileSync(mcpFile, 'utf8'), '{ not json', 'a broken user file must be left untouched');
}

function testShellArgUsesForwardSlashesForWindowsPaths(): void {
    assert.strictEqual(toShellArg('C:\\Users\\NF\\dist\\hook.js'), 'C:/Users/NF/dist/hook.js');
    assert.strictEqual(toShellArg('C:\\Program Files\\iranti\\hook.js'), '"C:/Program Files/iranti/hook.js"');
    assert.strictEqual(toShellArg('--event'), '--event');
    assert.strictEqual(toShellArg('/usr/lib/iranti/hook.js'), '/usr/lib/iranti/hook.js');
}

function testRuleHasNoEmDashesOrClaudePrefixes(): void {
    const rule = buildCursorRule();
    assert.ok(!rule.includes('\u2014'), 'rule text should not contain em dashes');
}

// ── cursor-memory-hook: pure helpers ─────────────────────────────────

function testBookkeepingRowsAreDropped(): void {
    const facts = workingMemoryToBriefFacts([
        { entityKey: 'agent/main_agent/profile', summary: 'Agent profile', confidence: 100, source: 'registry' },
        { entityKey: 'system/session_ledger/recent_learning_1', summary: 'ledger', confidence: 100, source: 'ledger' },
        { entityKey: 'project/demo/deploy_target', summary: 'Deploys to Fly', confidence: 90, source: 'Cursor' },
        { entityKey: 'broken', summary: 'no key' },
        { entityKey: 'project/demo/empty', summary: '' },
    ]);
    assert.deepStrictEqual(facts.map((fact) => `${fact.entity}/${fact.key}`), ['project/demo/deploy_target']);
}

function testMergeDedupesAndCaps(): void {
    const fact = (key: string): BriefFact => ({ entity: 'project/demo', key, summary: key, confidence: 90, source: 's' });
    const merged = mergeBriefFacts([fact('a'), fact('b')], [fact('b'), fact('c'), fact('d')], 3);
    assert.deepStrictEqual(merged.map((f) => f.key), ['a', 'b', 'c'], 'project facts first, duplicates dropped, capped');
}

function testContextFormatting(): void {
    const withFacts = formatCursorSessionContext(
        [{ entity: 'project/demo', key: 'marker', summary: 'Marker is harmattan-42', confidence: 90, source: 'Cursor' }],
        'demo',
        'project/demo',
    );
    assert.match(withFacts, /^\[Iranti Session Memory\]/);
    assert.match(withFacts, /memory entity: project\/demo/);
    assert.match(withFacts, /harmattan-42/);

    const empty = formatCursorSessionContext([], 'demo', 'project/demo');
    assert.match(empty, /No facts stored for this project yet/);

    assert.strictEqual(toCursorToolNames('call mcp__iranti__iranti_attend now'), 'call iranti_attend now');
}

function testProjectDirResolution(): void {
    assert.strictEqual(resolveCursorProjectDir({}, { CURSOR_PROJECT_DIR: '/from/env' }), '/from/env');
    assert.strictEqual(resolveCursorProjectDir({ workspace_roots: ['', '/from/payload'] }, {}), '/from/payload');
    assert.strictEqual(resolveCursorProjectDir({}, {}), process.cwd());
}

async function main(): Promise<void> {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iranti-cursor-setup-'));
    const tests: Array<[string, () => void]> = [
        ['fresh project gets mcp.json, rule, and sessionStart hook', () => testFreshProjectGetsAllThreeFiles(root)],
        ['rerun is idempotent', () => testRerunIsIdempotent(root)],
        ['merges with existing Cursor config', () => testMergesWithExistingCursorConfig(root)],
        ['switching launch target replaces the iranti hook in place', () => testSwitchingLaunchTargetReplacesIrantiHookInPlace(root)],
        ['invalid existing JSON is refused, not clobbered', () => testInvalidExistingJsonIsRefusedNotClobbered(root)],
        ['hook command uses forward slashes for Windows paths', testShellArgUsesForwardSlashesForWindowsPaths],
        ['rule text has no em dashes', testRuleHasNoEmDashesOrClaudePrefixes],
        ['hook drops agent/system bookkeeping rows', testBookkeepingRowsAreDropped],
        ['hook merges project and handshake facts', testMergeDedupesAndCaps],
        ['hook formats the injected context', testContextFormatting],
        ['hook resolves the project dir', testProjectDirResolution],
    ];

    let failed = 0;
    try {
        for (const [name, test] of tests) {
            try {
                test();
                console.log(`  PASS  ${name}`);
            } catch (error) {
                failed += 1;
                console.error(`  FAIL  ${name}\n${error instanceof Error ? error.stack : String(error)}`);
            }
        }
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }

    console.log(`\ncursor-setup tests: ${tests.length - failed}/${tests.length} passed`);
    process.exit(failed === 0 ? 0 : 1);
}

void main();
