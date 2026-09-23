import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { hasInstalledIranti } from '../../src/lib/installedIranti';

const repoRoot = path.resolve(__dirname, '..', '..');
const isWindows = process.platform === 'win32';

/** PATH with node and the OS shell but no `iranti`, plus an optional shim dir first. */
function envWithPath(extraDir?: string): NodeJS.ProcessEnv {
    const systemDirs = isWindows
        ? [path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32'), process.env.SystemRoot ?? 'C:\\Windows']
        : ['/usr/bin', '/bin'];
    const dirs = [extraDir, path.dirname(process.execPath), ...systemDirs].filter((d): d is string => Boolean(d));
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const key of Object.keys(env)) {
        if (key.toUpperCase() === 'PATH') delete env[key];
    }
    env.PATH = dirs.join(path.delimiter);
    return env;
}

function writeShim(dir: string): void {
    fs.mkdirSync(dir, { recursive: true });
    if (isWindows) {
        fs.writeFileSync(path.join(dir, 'iranti.cmd'), [
            '@echo off',
            'if "%1"=="fail" exit /b 1',
            'echo fake iranti %*',
            'exit /b 0',
            '',
        ].join('\r\n'), 'utf8');
    } else {
        const shim = path.join(dir, 'iranti');
        fs.writeFileSync(shim, '#!/bin/sh\n[ "$1" = fail ] && exit 1\necho "fake iranti $*"\n', 'utf8');
        fs.chmodSync(shim, 0o755);
    }
}

function main(): void {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iranti-probe-'));
    const shimDir = path.join(root, 'bin');
    writeShim(shimDir);

    const cases: Array<[string, () => void]> = [
        ['no iranti on PATH -> false, even from inside the iranti repo', () => {
            // The old spawnSyncResolved-based probe answered true here on Windows,
            // because it resolved `iranti` to this repo's own bin/iranti.js.
            assert.strictEqual(hasInstalledIranti(['mcp', '--help'], { cwd: repoRoot, env: envWithPath() }), false);
        }],
        ['iranti on PATH that succeeds -> true', () => {
            assert.strictEqual(hasInstalledIranti(['mcp', '--help'], { cwd: root, env: envWithPath(shimDir) }), true);
        }],
        ['iranti on PATH that fails the command -> false', () => {
            assert.strictEqual(hasInstalledIranti(['fail'], { cwd: root, env: envWithPath(shimDir) }), false);
        }],
        ['expectStdout rejects a CLI whose output does not match', () => {
            const env = envWithPath(shimDir);
            assert.strictEqual(hasInstalledIranti(['cursor-hook', '--help'], { cwd: root, env, expectStdout: 'fake iranti cursor-hook' }), true);
            assert.strictEqual(hasInstalledIranti(['cursor-hook', '--help'], { cwd: root, env, expectStdout: 'Cursor -> Iranti' }), false);
        }],
    ];

    let failed = 0;
    try {
        for (const [name, run] of cases) {
            try {
                run();
                console.log(`  PASS  ${name}`);
            } catch (error) {
                failed += 1;
                console.error(`  FAIL  ${name}\n${error instanceof Error ? error.stack : String(error)}`);
            }
        }
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
    console.log(`\ninstalled-iranti probe tests: ${cases.length - failed}/${cases.length} passed`);
    process.exit(failed === 0 ? 0 : 1);
}

main();
