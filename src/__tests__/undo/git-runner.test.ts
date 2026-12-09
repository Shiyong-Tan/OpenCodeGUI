jest.mock('child_process', () => ({ spawn: jest.fn() }));
import * as cp from 'child_process';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { runGit } from '../../undo/GitRunner';

const repo = { repoId: 'fixture', gitDir: 'D:/workspace/.opencode/repo.git',
    workTree: 'D:/workspace', indexFile: 'D:/workspace/.opencode/repo.git/index' };
const spawn = cp.spawn as jest.Mock;
afterEach(() => jest.resetAllMocks());

function child() {
    return Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: jest.fn() });
}

test('bounds the total command length rather than only the number of paths', async () => {
    const paths = Array.from({ length: 205 }, (_, i) => `${'long path/'.repeat(20)}file-${i}.txt`);
    spawn.mockImplementation((_command: string, args: string[]) => {
        if (args.join(' ').length > 32700) throw Object.assign(Error('spawn ENAMETOOLONG'), { code: 'ENAMETOOLONG' });
        const process = child(); queueMicrotask(() => process.emit('close', 0)); return process;
    });
    expect(await runGit(repo, ['add'], { paths })).toMatchObject({ code: 0 });
    const received = spawn.mock.calls.flatMap(([, args]: [string, string[]]) => args.slice(args.indexOf('--') + 1));
    expect(received).toEqual(paths);
    expect(spawn.mock.calls.length).toBeGreaterThan(2);
    expect(spawn.mock.calls.every(([, args]) => args.join(' ').length < 32700)).toBe(true);
});

test('reports a synchronous spawn failure as a failed Git result', async () => {
    spawn.mockImplementation(() => { throw Object.assign(Error('spawn ENAMETOOLONG'), { code: 'ENAMETOOLONG' }); });
    await expect(runGit(repo, ['add'], { paths: ['file.txt'] })).resolves.toMatchObject({ code: 1, stderr: expect.stringContaining('ENAMETOOLONG') });
});

test('settles on an asynchronous launch error even if no close event arrives', async () => {
    spawn.mockImplementation(() => {
        const process = child(); queueMicrotask(() => process.emit('error', Object.assign(Error('not found'), { code: 'ENOENT' })));
        return process;
    });
    await expect(runGit(repo, ['status'])).resolves.toMatchObject({ code: 1, stderr: expect.stringContaining('ENOENT') });
});

test('does not run later chunks after Git rejects a batch', async () => {
    spawn.mockImplementation(() => { const process = child(); queueMicrotask(() => process.emit('close', 1)); return process; });
    expect((await runGit(repo, ['add'], { paths: Array.from({ length: 401 }, (_, i) => `file-${i}`) })).code).toBe(1);
    expect(spawn).toHaveBeenCalledTimes(1);
});
