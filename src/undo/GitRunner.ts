import * as cp from 'child_process';
import { GitRepoRef, WIN_PATHSPEC_CHUNK } from './types';

type RunGitOptions = {
    input?: string;
    paths?: string[];
    commitIdentity?: boolean;
    env?: Record<string, string>;
    timeoutMs?: number;
    cwd?: string;
};

const COMMAND_LENGTH_BUDGET = 24000;
// Conservative UTF-16 bound, including Windows quoting/backslash expansion.
const argumentLength = (value: string): number => value.length * 2 + 3;

const buildChunks = (paths: string[], fixedLength: number): string[][] => {
    const chunks: string[][] = [];
    let current: string[] = [];
    let currentLength = fixedLength;
    for (const p of paths) {
        const length = argumentLength(p);
        if (fixedLength + length > COMMAND_LENGTH_BUDGET) throw new Error('Git path exceeds the command length budget.');
        if (current.length && (current.length >= WIN_PATHSPEC_CHUNK || currentLength + length > COMMAND_LENGTH_BUDGET)) {
            chunks.push(current);
            current = [];
            currentLength = fixedLength;
        }
        current.push(p);
        currentLength += length;
    }
    if (current.length) chunks.push(current);
    return chunks;
};

const runOnce = (repo: GitRepoRef, args: string[], opts?: RunGitOptions): Promise<{ stdout: string; stderr: string; code: number }> => {
    return new Promise((resolve) => {
        const commitIdentity = Boolean(opts?.commitIdentity);
        const finalArgs = commitIdentity
            ? ['-c', 'user.name=OpenCode', '-c', 'user.email=opencode@local', ...args]
            : args;
        const env = {
            ...process.env,
            ...opts?.env,
            // Concrete workspace names (including brackets) must not expand to siblings.
            ...(opts?.paths ? { GIT_LITERAL_PATHSPECS: '1' } : {}),
            GIT_INDEX_FILE: repo.indexFile,
            GIT_WORK_TREE: repo.workTree,
            GIT_CONFIG_NOSYSTEM: '1'
        };
        let child: cp.ChildProcess;
        try {
            child = cp.spawn('git', ['--git-dir', repo.gitDir, '--work-tree', repo.workTree, ...finalArgs], {
                env,
                cwd: opts?.cwd || repo.workTree,
                shell: false,
                windowsHide: true
            });
        } catch (error) {
            resolve({ stdout: '', stderr: String(error), code: 1 });
            return;
        }
        let stdout = '';
        let stderr = '';
        const timeout = typeof opts?.timeoutMs === 'number' ? opts.timeoutMs : 60000;
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            stderr += `Git command timed out after ${timeout}ms.`;
            child.kill();
        }, timeout);
        child.stdout?.setEncoding?.('utf8');
        child.stderr?.setEncoding?.('utf8');
        child.stdout?.on('data', (data) => {
            stdout += String(data);
        });
        child.stderr?.on('data', (data) => {
            stderr += String(data);
        });
        child.on('close', (code) => {
            clearTimeout(timer);
            resolve({ stdout, stderr, code: !timedOut && typeof code === 'number' ? code : 1 });
        });
        child.on('error', (error: NodeJS.ErrnoException) => {
            clearTimeout(timer);
            resolve({ stdout, stderr: `${stderr}${error.code || 'spawn-error'}: ${error.message}`, code: 1 });
        });
        // Git's exit/error owns the result if it closes before consuming stdin.
        child.stdin?.on('error', () => undefined);
        child.stdin?.end(opts?.input);
    });
};

export const runGit = async (
    repo: GitRepoRef,
    args: string[],
    opts?: RunGitOptions
): Promise<{ stdout: string; stderr: string; code: number }> => {
    const paths = Array.isArray(opts?.paths) ? opts.paths : undefined;
    if (paths && paths.length === 0) {
        return { stdout: '', stderr: '', code: 0 };
    }
    if (!paths) {
        return runOnce(repo, args, opts);
    }
    const fixedArgs = ['git', '--git-dir', repo.gitDir, '--work-tree', repo.workTree,
        ...(opts?.commitIdentity ? ['-c', 'user.name=OpenCode', '-c', 'user.email=opencode@local'] : []), ...args, '--'];
    let chunks: string[][];
    try { chunks = buildChunks(paths, fixedArgs.reduce((total, value) => total + argumentLength(value), 0)); }
    catch (error) { return { stdout: '', stderr: String(error), code: 1 }; }
    let stdout = '';
    let stderr = '';
    let code = 0;
    for (const chunk of chunks) {
        const result = await runOnce(repo, [...args, '--', ...chunk], opts);
        stdout += result.stdout;
        stderr += result.stderr;
        if (result.code !== 0) {
            code = result.code;
            break;
        }
    }
    return { stdout, stderr, code };
};
