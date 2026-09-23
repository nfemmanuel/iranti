/**
 * Detects whether an installed `iranti` CLI is on PATH and supports a command.
 *
 * Host setup commands (codex-setup, copilot-setup, cursor-setup) use this to
 * decide between registering `iranti ...` (the installed CLI) and
 * `node <repo>/dist/scripts/...` (a repo build).
 *
 * It deliberately does NOT use spawnSyncResolved: on Windows that resolves
 * `iranti` to the package running the current script, so from a repo build it
 * always answers "yes" about itself, even when no `iranti` is on PATH and the
 * host would fail to launch the registered command. Hosts launch commands via
 * PATH, so the probe goes through a shell and PATH the same way.
 */
import { spawnSync } from 'node:child_process';

export type InstalledIrantiProbeOptions = {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    /** Require this text in stdout, to reject an older CLI that answers `--help` generically. */
    expectStdout?: string;
    timeoutMs?: number;
};

export function hasInstalledIranti(args: string[], options: InstalledIrantiProbeOptions = {}): boolean {
    const result = spawnSync(['iranti', ...args].join(' '), {
        cwd: options.cwd,
        env: options.env ?? process.env,
        shell: true,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: options.timeoutMs ?? 30_000,
        windowsHide: true,
    });
    if (result.error || result.status !== 0) return false;
    return options.expectStdout ? (result.stdout ?? '').includes(options.expectStdout) : true;
}
