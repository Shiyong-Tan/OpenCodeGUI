import * as fs from 'fs';
import * as path from 'path';
import * as cp from 'child_process';
import * as vscode from 'vscode';
import { GitRepoManager } from './GitRepoManager';
import { GitSessionMapStore } from './GitSessionMapStore';
import { RepoLockManager } from './GitLock';
import { explainNormalizeRepoPath, normalizeRepoPath, normalizeTouchedFiles } from './GitPathUtils';
import { runGit } from './GitRunner';
import { resolveCurrentOwnerMsgId } from './ownershipResolver';
import {
    ConflictInfo,
    EMPTY_TREE_HASH,
    FileChangeSpec,
    GitCapabilities,
    GitRepoRef,
    RestoreResult,
    SessionMap,
    SessionEntry,
    UndoResult
} from './types';

type Logger = (message: string) => void;

type FinalizeBindingOptions = {
    allowNoCommitTerminal?: boolean;
};

type BaselineConfig = {
    mode: 'heuristic' | 'allowGlobsOnly';
    allowGlobs: string[];
    excludeGlobs: string[];
    maxFileSizeBytes: number;
    maxTotalBytes: number;
    denyExts: Set<string>;
};

const flattenChanges = (changes: FileChangeSpec[]): FileChangeSpec[] => {
    const out: FileChangeSpec[] = [];
    for (const change of changes) {
        if (change.type === 'multi') {
            out.push(...flattenChanges(change.items));
        } else {
            out.push(change);
        }
    }
    return out;
};

const unique = (list: string[]): string[] => Array.from(new Set(list));

const isCommandLikeTouchedPath = (value: string): boolean => {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!trimmed) return true;
    if (trimmed.startsWith('-')) return true;
    if (/[\r\n]/.test(trimmed)) return true;
    if (/[*?]/.test(trimmed)) return true;
    if (/[|;&<>`'"]/.test(trimmed)) return true;
    return false;
};

export class GitUndoEngine {
    private readonly repoManager: GitRepoManager;
    private readonly mapStore: GitSessionMapStore;
    private readonly lockManager: RepoLockManager;
    private readonly workspaceRoot: string;
    private readonly logger: Logger;
    private capabilities: GitCapabilities = { gitAvailable: false, reason: 'unknown' };

    constructor(workspaceRoot: string, logger: Logger) {
        this.workspaceRoot = workspaceRoot;
        this.logger = logger;
        this.repoManager = new GitRepoManager(workspaceRoot, logger);
        this.mapStore = new GitSessionMapStore(workspaceRoot, logger);
        this.lockManager = new RepoLockManager();
    }

    private getBaselineConfig(): BaselineConfig {
        const config = vscode.workspace.getConfiguration('opencode.undo');
        const mode = config.get<string>('baselineMode', 'heuristic') === 'allowGlobsOnly'
            ? 'allowGlobsOnly'
            : 'heuristic';
        const allowGlobs = config.get<string[]>('baselineAllowGlobs', []) || [];
        const excludeGlobs = config.get<string[]>('baselineExcludeGlobs', []) || [];
        const maxFileSizeMb = config.get<number>('baselineMaxFileSizeMB', 5);
        const maxTotalMb = config.get<number>('baselineMaxTotalMB', 200);
        const denyExts = new Set([
            '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.ico', '.svg', '.tif', '.tiff', '.heic',
            '.mp4', '.mov', '.avi', '.mkv', '.mp3', '.wav', '.ogg', '.flac',
            '.zip', '.tar', '.gz', '.bz2', '.7z', '.rar', '.xz', '.tgz', '.zst',
            '.exe', '.dll', '.so', '.dylib', '.bin', '.dat', '.pdb', '.a', '.o', '.obj', '.class', '.jar', '.wasm',
            '.model', '.onnx', '.pt', '.pth', '.gguf', '.npy', '.npz', '.h5', '.hdf5', '.mat',
            '.pdf', '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx',
            '.db', '.sqlite', '.parquet', '.arrow'
        ]);
        return {
            mode,
            allowGlobs,
            excludeGlobs,
            maxFileSizeBytes: Math.max(1, maxFileSizeMb) * 1024 * 1024,
            maxTotalBytes: Math.max(1, maxTotalMb) * 1024 * 1024,
            denyExts
        };
    }

    private buildExcludeGlob(defaults: string[], extra: string[]): string | undefined {
        const merged = [...defaults, ...extra].filter(Boolean);
        if (!merged.length) return undefined;
        if (merged.length === 1) return merged[0];
        return `{${merged.join(',')}}`;
    }

    private async listFilesFromWorkspaceGitignore(): Promise<string[] | null> {
        const gitDir = path.join(this.workspaceRoot, '.git');
        if (!fs.existsSync(gitDir)) return null;
        return new Promise((resolve) => {
            cp.execFile(
                'git',
                ['-C', this.workspaceRoot, 'ls-files', '-co', '--exclude-standard', '-z'],
                { timeout: 20000, windowsHide: true },
                (err, stdout) => {
                    if (err) {
                        this.logger(`baseline.scan.gitLsFiles.fail | err=${String(err)}`);
                        resolve(null);
                        return;
                    }
                    const raw = String(stdout || '');
                    const files = raw
                        .split('\0')
                        .map((line) => line.trim())
                        .filter((line) => Boolean(line))
                        .map((line) => normalizeRepoPath(this.workspaceRoot, line))
                        .filter((line): line is string => line !== null);
                    this.logger(`baseline.scan.gitLsFiles.ok | count=${files.length}`);
                    resolve(files);
                }
            );
        });
    }

    private async scanBaselineFiles(config: BaselineConfig): Promise<string[]> {
        const gitListed = await this.listFilesFromWorkspaceGitignore();
        if (gitListed && gitListed.length) {
            const fileSet = new Set<string>();
            let totalBytes = 0;
            for (const normalized of gitListed) {
                if (fileSet.has(normalized)) continue;
                const fsPath = path.join(this.workspaceRoot, normalized);
                let stat: fs.Stats;
                try {
                    stat = await fs.promises.lstat(fsPath);
                } catch {
                    continue;
                }
                if (stat.isSymbolicLink() || !stat.isFile()) continue;
                if (stat.size > config.maxFileSizeBytes) continue;
                if (totalBytes + stat.size > config.maxTotalBytes) {
                    this.logger(`baseline.maxTotalExceeded | limit=${config.maxTotalBytes}`);
                    continue;
                }
                const ext = path.extname(fsPath).toLowerCase();
                if (ext && config.denyExts.has(ext)) continue;

                let fd: fs.promises.FileHandle | undefined;
                try {
                    fd = await fs.promises.open(fsPath, 'r');
                    const buffer = Buffer.alloc(8192);
                    const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
                    const slice = buffer.subarray(0, bytesRead);
                    if (slice.includes(0)) continue;
                } catch {
                    continue;
                } finally {
                    if (fd) {
                        try { await fd.close(); } catch { /* ignore */ }
                    }
                }

                fileSet.add(normalized);
                totalBytes += stat.size;
            }
            return Array.from(fileSet);
        }

        const defaults = [
            '**/.git/**',
            '**/.opencode/**',
            '**/node_modules/**',
            '**/dist/**',
            '**/build/**',
            '**/.next/**',
            '**/out/**',
            '**/target/**',
            '**/bin/**',
            '**/obj/**'
        ];
        const exclude = this.buildExcludeGlob(defaults, config.excludeGlobs);
        const includePatterns = config.mode === 'allowGlobsOnly' && config.allowGlobs.length
            ? config.allowGlobs
            : ['**/*'];
        const fileSet = new Set<string>();
        let totalBytes = 0;

        for (const pattern of includePatterns) {
            const relative = new vscode.RelativePattern(this.workspaceRoot, pattern);
            const uris = await vscode.workspace.findFiles(relative, exclude);
            for (const uri of uris) {
                const fsPath = uri.fsPath;
                const normalized = normalizeRepoPath(this.workspaceRoot, fsPath);
                if (!normalized) continue;
                if (fileSet.has(normalized)) continue;

                let stat: fs.Stats;
                try {
                    stat = await fs.promises.lstat(fsPath);
                } catch {
                    continue;
                }
                if (stat.isSymbolicLink() || !stat.isFile()) continue;
                if (stat.size > config.maxFileSizeBytes) continue;
                if (totalBytes + stat.size > config.maxTotalBytes) {
                    this.logger(`baseline.maxTotalExceeded | limit=${config.maxTotalBytes}`);
                    continue;
                }
                const ext = path.extname(fsPath).toLowerCase();
                if (ext && config.denyExts.has(ext)) continue;

                let fd: fs.promises.FileHandle | undefined;
                try {
                    fd = await fs.promises.open(fsPath, 'r');
                    const buffer = Buffer.alloc(8192);
                    const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
                    const slice = buffer.subarray(0, bytesRead);
                    if (slice.includes(0)) {
                        continue;
                    }
                } catch {
                    continue;
                } finally {
                    if (fd) {
                        try { await fd.close(); } catch { /* ignore */ }
                    }
                }

                fileSet.add(normalized);
                totalBytes += stat.size;
            }
        }
        return Array.from(fileSet);
    }

    private getBaselineMarkerPath(repo: GitRepoRef): string {
        return path.join(repo.gitDir, 'baseline.json');
    }

    private async readBaselineMarker(repo: GitRepoRef): Promise<string | null> {
        const markerPath = this.getBaselineMarkerPath(repo);
        if (!fs.existsSync(markerPath)) return null;
        try {
            const raw = await fs.promises.readFile(markerPath, 'utf-8');
            const parsed = JSON.parse(raw);
            return typeof parsed?.baselineCommit === 'string' ? parsed.baselineCommit : null;
        } catch {
            return null;
        }
    }

    private async writeBaselineMarker(repo: GitRepoRef, baselineCommit: string): Promise<void> {
        const markerPath = this.getBaselineMarkerPath(repo);
        const tmpPath = `${markerPath}.tmp`;
        await fs.promises.writeFile(tmpPath, JSON.stringify({ baselineCommit }, null, 2), 'utf-8');
        try {
            await fs.promises.unlink(markerPath);
        } catch {
            // ignore
        }
        await fs.promises.rename(tmpPath, markerPath);
    }

    private async createBaselineCommit(repo: GitRepoRef, tag: string): Promise<string | null> {
        const marker = await this.readBaselineMarker(repo);
        if (marker) return marker;
        this.logger(`baseline.init.start | sessionId=${tag}`);
        const config = this.getBaselineConfig();
        const baselineFiles = await this.scanBaselineFiles(config);
        this.logger(`baseline.fileCount | sessionId=${tag} count=${baselineFiles.length}`);
        if (baselineFiles.length) {
            let addResult = await runGit(repo, ['add'], { paths: baselineFiles });
            this.logger(`baseline.add.result | sessionId=${tag} code=${addResult.code} stderr=${addResult.stderr.trim() || 'null'}`);
            if (addResult.code !== 0) {
                const cleaned = await this.filterSafeAddPaths(repo, baselineFiles);
                if (cleaned.length && cleaned.length < baselineFiles.length) {
                    this.logger(`baseline.add.retry | sessionId=${tag} before=${baselineFiles.length} after=${cleaned.length}`);
                    addResult = await runGit(repo, ['add'], { paths: cleaned });
                    this.logger(`baseline.add.retry.result | sessionId=${tag} code=${addResult.code} stderr=${addResult.stderr.trim() || 'null'}`);
                }
            }
            if (addResult.code !== 0) {
                this.logger(`baseline.failed | sessionId=${tag} reason=add-failed`);
                return null;
            }
        }
        const staged = await runGit(repo, ['diff', '--cached', '--name-only']);
        const stagedList = staged.stdout.trim();
        const stagedEmpty = !stagedList;
        const stagedCount = stagedList ? stagedList.split('\n').filter(Boolean).length : 0;
        this.logger(`baseline.cached.count | sessionId=${tag} count=${stagedCount}`);
        const commitArgs = stagedEmpty
            ? ['commit', '--allow-empty', '-m', 'baseline']
            : ['commit', '-m', 'baseline'];
        const commitResult = await runGit(repo, commitArgs, { commitIdentity: true });
        this.logger(`baseline.commit.result | sessionId=${tag} code=${commitResult.code} stderr=${commitResult.stderr.trim() || 'null'}`);
        if (commitResult.code !== 0) {
            this.logger(`baseline.failed | sessionId=${tag} reason=commit-failed`);
            return null;
        }
        const head = await runGit(repo, ['rev-parse', 'HEAD']);
        const baselineCommit = head.stdout.trim();
        await this.writeBaselineMarker(repo, baselineCommit);
        this.logger(`baseline.commitHash | sessionId=${tag} commit=${baselineCommit}`);
        return baselineCommit;
    }

    private async ensureBaseline(repo: GitRepoRef, sessionId: string, map: import('./types').SessionMap): Promise<import('./types').SessionMap> {
        if (map.baselineCommit) return map;
        if (map.headCommit) {
            const updated = { ...map, baselineCommit: map.headCommit };
            await this.mapStore.saveSessionMap(sessionId, updated);
            return updated;
        }
        const marker = await this.readBaselineMarker(repo);
        if (marker) {
            const next = { ...map, baselineCommit: marker, headCommit: map.headCommit || marker };
            await this.mapStore.saveSessionMap(sessionId, next);
            return next;
        }
        const baselineCommit = await this.createBaselineCommit(repo, sessionId);
        if (!baselineCommit) return map;
        const updated = { ...map, baselineCommit, headCommit: baselineCommit };
        await this.mapStore.saveSessionMap(sessionId, updated);
        return updated;
    }

    public async detectGitCapabilities(): Promise<GitCapabilities> {
        this.capabilities = await this.repoManager.detectGitCapabilities();
        return this.capabilities;
    }

    public async ensureBaselineReady(sessionId: string, turnKey?: string): Promise<{ ok: boolean; reason?: string }> {
        if (!this.isEnabled()) {
            return { ok: false, reason: 'git-disabled' };
        }
        if (!sessionId) {
            return { ok: false, reason: 'missing-session' };
        }
        const repo = await this.repoManager.resolveRepo(sessionId, turnKey);
        return this.lockManager.withRepoLock(repo, this.logger, async () => {
            const map = await this.mapStore.loadSessionMap(sessionId, repo.repoId);
            const updated = await this.ensureBaseline(repo, sessionId, map);
            const ok = Boolean(updated.baselineCommit);
            this.logger(`baseline.ready | sessionId=${sessionId} ok=${String(ok)}`);
            return ok ? { ok: true } : { ok: false, reason: 'baseline-failed' };
        });
    }

    public async ensureBaselineForTurn(turnKey: string): Promise<{ ok: boolean; reason?: string }> {
        if (!this.isEnabled()) {
            return { ok: false, reason: 'git-disabled' };
        }
        if (!turnKey) {
            return { ok: false, reason: 'missing-turnKey' };
        }
        const repo = await this.repoManager.resolveRepo(undefined, turnKey);
        return this.lockManager.withRepoLock(repo, this.logger, async () => {
            const baselineCommit = await this.createBaselineCommit(repo, turnKey);
            const ok = Boolean(baselineCommit);
            this.logger(`baseline.ready | sessionId=${turnKey} ok=${String(ok)}`);
            return ok ? { ok: true } : { ok: false, reason: 'baseline-failed' };
        });
    }

    public getCapabilities(): GitCapabilities {
        return this.capabilities;
    }

    public isEnabled(): boolean {
        return Boolean(this.capabilities.gitAvailable);
    }

    public async commitFileChanges(
        sessionId: string,
        turnKey: string,
        tmpKey: string | undefined,
        assistantMsgId: string | undefined,
        changes: FileChangeSpec[],
        messageIndex?: number,
        reportBinding?: { messageIds: string[] }
    ): Promise<{ commitHash?: string; baseCommit?: string; touchedFiles: string[] }>
    {
        if (!this.isEnabled()) {
            this.logger(`commit.skip | reason=git-disabled sessionId=${sessionId}`);
            return { touchedFiles: [] };
        }
        if (!sessionId || !turnKey) {
            this.logger(`commit.skip | reason=missing-session-or-turn sessionId=${sessionId || 'null'} turnKey=${turnKey || 'null'}`);
            return { touchedFiles: [] };
        }
        const repo = await this.repoManager.resolveRepo(sessionId, turnKey);
        return this.lockManager.withRepoLock(repo, this.logger, async () => {
            const flat = flattenChanges(changes);
            const normalizedChanges: FileChangeSpec[] = [];
            const rawPaths: string[] = [];
            const normalizationTrace: string[] = [];
            for (const item of flat) {
                if (item.type === 'rename') {
                    const oldExplain = explainNormalizeRepoPath(this.workspaceRoot, item.oldPath);
                    const newExplain = explainNormalizeRepoPath(this.workspaceRoot, item.newPath);
                    normalizationTrace.push(`rename.old raw=${item.oldPath} reason=${oldExplain.reason} normalized=${oldExplain.normalized || 'null'} abs=${oldExplain.abs || 'null'} root=${oldExplain.root || 'null'}`);
                    normalizationTrace.push(`rename.new raw=${item.newPath} reason=${newExplain.reason} normalized=${newExplain.normalized || 'null'} abs=${newExplain.abs || 'null'} root=${newExplain.root || 'null'}`);
                    const oldPath = oldExplain.normalized;
                    const newPath = newExplain.normalized;
                    if (oldPath && newPath) {
                        normalizedChanges.push({ type: 'rename', oldPath, newPath });
                        rawPaths.push(oldPath, newPath);
                    }
                    continue;
                }
                if ('path' in item) {
                    if (isCommandLikeTouchedPath(item.path)) {
                        normalizationTrace.push(`path raw=${item.path} reason=command-like-rejected normalized=null`);
                        this.logger(`commit.path.reject | sessionId=${sessionId} reason=command-like raw=${JSON.stringify(item.path)}`);
                        continue;
                    }
                    const explain = explainNormalizeRepoPath(this.workspaceRoot, item.path);
                    normalizationTrace.push(`path raw=${item.path} reason=${explain.reason} normalized=${explain.normalized || 'null'} abs=${explain.abs || 'null'} root=${explain.root || 'null'}`);
                    const normalized = explain.normalized;
                    if (normalized) {
                        normalizedChanges.push({ type: item.type, path: normalized } as FileChangeSpec);
                        rawPaths.push(normalized);
                    }
                }
            }
            const touchedFiles = normalizeTouchedFiles(this.workspaceRoot, rawPaths);
            this.logger(`commit.trace | sessionId=${sessionId} workspaceRoot=${this.workspaceRoot} flat=${flat.length} normalizedChanges=${normalizedChanges.length} rawPaths=${JSON.stringify(rawPaths)} touchedFiles=${JSON.stringify(touchedFiles)}`);
            for (const trace of normalizationTrace) {
                this.logger(`commit.trace.path | sessionId=${sessionId} ${trace}`);
            }
            if (!touchedFiles.length && !reportBinding) {
                this.logger(`commit.noop | reason=no-touched-files sessionId=${sessionId}`);
                return { touchedFiles };
            }
            const map = await this.mapStore.loadSessionMap(sessionId, repo.repoId);
            const ensured = await this.ensureBaseline(repo, sessionId, map);
            if (!ensured.baselineCommit) {
                this.logger(`commit.skip | reason=baseline-not-ready sessionId=${sessionId}`);
                return { touchedFiles: [] };
            }

            const stage=async(args:string[],paths?:string[])=>{const result=await runGit(repo,args,{paths});if(result.code!==0)throw Error(`Git staging failed: ${result.stderr}`);};
            await stage(['read-tree','HEAD']);
            for (const item of normalizedChanges) {
                if (item.type === 'delete') {
                    // A delayed deletion receipt must never unlink a recreated file.
                    if (fs.existsSync(path.join(repo.workTree,item.path))) throw Error('Stale deletion receipt: '+item.path);
                    await stage(['rm','--cached','--ignore-unmatch'],[item.path]);
                } else if (item.type === 'rename') {
                    await stage(['add','-A'],[item.oldPath,item.newPath]);
                } else if (item.type === 'create' || item.type === 'update') {
                    await stage(['add'],[item.path]);
                } else if (item.type === 'multi') {
                    // already flattened
                }
            }

            const staged = await runGit(repo, ['diff', '--cached', '--name-only', '--no-renames', '-z']);
            if(staged.code!==0)throw Error(`Git staged diff failed: ${staged.stderr}`);
            const stagedList = staged.stdout;
            if (reportBinding) {
                const key = (file:string) => process.platform === 'win32' ? file.toLowerCase() : file;
                const allowed = new Set(touchedFiles.map(key));
                if (stagedList.split('\0').some(file => file && !allowed.has(key(file)))) {
                    throw Error('Checkpoint contains files outside the reported file list.');
                }
            }
            if (!stagedList && !reportBinding) {
                this.logger(`commit.noop | reason=empty-staged sessionId=${sessionId}`);
                return { touchedFiles };
            }

            const commitMsg = `opencode: ${turnKey} ${Date.now()}`;
            const commitResult = await runGit(repo, ['commit', ...(reportBinding ? ['--allow-empty'] : []), '-m', commitMsg], { commitIdentity: true });
            if (commitResult.code !== 0) {
                this.logger(`commit.fail | sessionId=${sessionId} err=${commitResult.stderr.trim()}`);
                return { touchedFiles };
            }
            const head = await runGit(repo, ['rev-parse', 'HEAD']);
            const commitHash = head.stdout.trim();
            if (head.code !== 0 || !commitHash) throw Error('Committed checkpoint identity unavailable');
            const entry: SessionEntry = {
                turnKey,
                tmpKey,
                assistantMsgId,
                messageIndex,
                commitHash,
                touchedFiles: reportBinding ? stagedList.split(/\0|\r?\n/).filter(Boolean) : touchedFiles,
                ...(reportBinding ? {promptOwned: true, undoPolicy: 'reported-sequential' as const} : {}),
                opType: normalizedChanges.length > 1 ? 'multi' : (normalizedChanges[0]?.type === 'rename' ? 'rename' : (normalizedChanges[0]?.type || 'update')),
                timestamp: Date.now()
            };
            const updated = this.mapStore.appendEntry({ ...ensured, headCommit: commitHash, currentBaseCommit: commitHash }, entry);
            if (tmpKey) {
                updated.tmpToCommit[tmpKey] = commitHash;
                const messageBaseCommit = ensured.currentBaseCommit || ensured.headCommit;
                if (messageBaseCommit) {
                    updated.tmpToBaseCommit[tmpKey] = messageBaseCommit;
                }
            }
            if (reportBinding) {
                const baseCommit = await this.getCommitParent(repo, commitHash);
                if (!baseCommit) throw Error('Reported checkpoint base unavailable');
                for (const id of reportBinding.messageIds) {
                    updated.msgToCommit[id] = commitHash;
                    updated.msgToBaseCommit[id] = baseCommit;
                    if (updated.blockedUndo) delete updated.blockedUndo[id];
                }
                updated.pendingPromptChanges = (updated.pendingPromptChanges || []).filter(id => !reportBinding.messageIds.includes(id));
                updated.uncheckpointedPromptChanges = (updated.uncheckpointedPromptChanges || []).filter(id => !reportBinding.messageIds.includes(id));
            }
            await this.mapStore.saveSessionMap(sessionId, updated);
            this.logger(`commit.ok | sessionId=${sessionId} commitHash=${commitHash} files=${entry.touchedFiles.length}`);
            return { commitHash, baseCommit: reportBinding ? updated.msgToBaseCommit[turnKey] : undefined, touchedFiles: entry.touchedFiles };
        });
    }

    public async commitReportedPromptChanges(sessionId:string,rootId:string,anchorId:string,changes:FileChangeSpec[],aliases:string[]=[]) {
        const result=await this.commitFileChanges(sessionId,rootId,undefined,anchorId,changes,undefined,{messageIds:unique([rootId,anchorId,...aliases])});
        if(!result.commitHash||!result.baseCommit)throw Error('Reported prompt checkpoint was not committed and bound');
        return result;
    }

    /** Sealed background work has an explicit prompt owner, independent of the live turn. */
    public async hasPendingPromptChanges(sessionId:string,rootId:string):Promise<boolean>{
        const repo=await this.repoManager.resolveRepo(sessionId,rootId);
        return (await this.mapStore.loadSessionMap(sessionId,repo.repoId)).pendingPromptChanges?.includes(rootId)===true;
    }
    public async mergePromptFileConflicts(sessionId:string,rootId:string,claims:readonly {rootId:string;shared:string[];supersededFiles?:string[];predecessors?:Record<string,Array<{rootId:string;before:number}>>}[]):Promise<string[]>{
        const repo=await this.repoManager.resolveRepo(sessionId,rootId);
        return this.lockManager.withRepoLock(repo,this.logger,async()=>{
            const map=await this.mapStore.loadSessionMap(sessionId,repo.repoId),blockedUndo={...map.blockedUndo};
            const samePath=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
            for(const claim of claims){
                const shared=unique([...claim.shared,...(claim.rootId===rootId?claim.supersededFiles||[]:[])]);
                for(const [file,previous] of Object.entries(claim.predecessors||{})){
                    // Sequential edits are separable only if the earlier file version
                    // was actually checkpointed before this execution began.
                    if(previous.some(p=>!map.entries.some(e=>e.turnKey===p.rootId&&e.commitHash===map.msgToCommit[p.rootId]&&
                        e.timestamp<=p.before&&e.touchedFiles.some(f=>samePath(f,file)))||
                        map.pendingPromptChanges?.includes(p.rootId)||map.uncheckpointedPromptChanges?.includes(p.rootId)||map.blockedUndo?.[p.rootId]?.some(f=>samePath(f,file))))shared.push(file);
                }
                if(shared.length)blockedUndo[claim.rootId]=unique([...(blockedUndo[claim.rootId]||[]),...shared]);
            }
            await this.mapStore.saveSessionMap(sessionId,{...map,blockedUndo});
            return blockedUndo[rootId]||[];
        });
    }
    public async markPromptChangesPending(sessionId:string,rootId:string,anchorId:string):Promise<void>{
        const repo=await this.repoManager.resolveRepo(sessionId,rootId);
        await this.lockManager.withRepoLock(repo,this.logger,async()=>{
            const map=await this.mapStore.loadSessionMap(sessionId,repo.repoId);
            await this.mapStore.saveSessionMap(sessionId,{...map,pendingPromptChanges:unique([...(map.pendingPromptChanges||[]),rootId,anchorId])});
        });
    }

    public async hasUncheckpointedPromptChanges(sessionId:string,rootId:string):Promise<boolean>{
        const repo=await this.repoManager.resolveRepo(sessionId,rootId);
        return (await this.mapStore.loadSessionMap(sessionId,repo.repoId)).uncheckpointedPromptChanges?.includes(rootId)===true;
    }
    /** Terminal collection without a checkpoint is unavailable, not an endlessly active writer. */
    public async markPromptCheckpointUnavailable(sessionId:string,rootId:string,anchorId:string,files:string[],aliases:string[]=[]):Promise<void>{
        const repo=await this.repoManager.resolveRepo(sessionId,rootId),ids=unique([rootId,anchorId,...aliases]);
        await this.lockManager.withRepoLock(repo,this.logger,async()=>{
            const map=await this.mapStore.loadSessionMap(sessionId,repo.repoId);
            const blockedUndo={...map.blockedUndo,...Object.fromEntries(ids.map(id=>[id,unique([...(map.blockedUndo?.[id]||[]),...files])]))};
            await this.mapStore.saveSessionMap(sessionId,{...map,blockedUndo,
                pendingPromptChanges:(map.pendingPromptChanges||[]).filter(id=>!ids.includes(id)),
                uncheckpointedPromptChanges:unique([...(map.uncheckpointedPromptChanges||[]),...ids])});
        });
    }

    public async commitPromptChanges(sessionId:string,rootId:string,anchorId:string,changes:FileChangeSpec[],shared:string[],aliases:string[]=[])
        :Promise<{commitHash?:string;baseCommit?:string;touchedFiles:string[]}> {
        const repo=await this.repoManager.resolveRepo(sessionId,rootId);
        const messageIds=unique([rootId,anchorId,...aliases]);
        // Persist an ambiguity fence before any commit, including shared-only/no-delta results.
        await this.lockManager.withRepoLock(repo,this.logger,async()=>{
            const map=await this.mapStore.loadSessionMap(sessionId,repo.repoId);
            if(shared.length){const blockedUndo={...map.blockedUndo,...Object.fromEntries(messageIds.map(id=>[id,unique([...(map.blockedUndo?.[id]||[]),...shared])]))};await this.mapStore.saveSessionMap(sessionId,{...map,blockedUndo});}
        });
        const result=changes.length?await this.commitFileChanges(sessionId,rootId,undefined,anchorId,changes):{touchedFiles:[]};
        if(changes.length&&!result.commitHash)throw Error('Prompt changes were not committed');
        return this.lockManager.withRepoLock(repo,this.logger,async()=>{
            const map=await this.mapStore.loadSessionMap(sessionId,repo.repoId);
            const priorCommits=new Set([map.msgToCommit[rootId],map.msgToCommit[anchorId]].filter(Boolean));
            const commitHash=result.commitHash||map.entries.filter(e=>e.turnKey===rootId).at(-1)?.commitHash||map.msgToCommit[rootId];
            const pendingPromptChanges=(map.pendingPromptChanges||[]).filter(id=>id!==rootId&&id!==anchorId);
            if(!commitHash){await this.mapStore.saveSessionMap(sessionId,{...map,pendingPromptChanges});return result;}
            const baseCommit=map.msgToBaseCommit[rootId]||await this.getCommitParent(repo,commitHash)||undefined;
            if(!baseCommit)throw Error('Background prompt commit base unavailable');
            await this.mapStore.saveSessionMap(sessionId,{...map,
                pendingPromptChanges,
                uncheckpointedPromptChanges:(map.uncheckpointedPromptChanges||[]).filter(id=>!messageIds.includes(id)),
                entries:map.entries.map(e=>e.commitHash===commitHash||priorCommits.has(e.commitHash)?{...e,promptOwned:true,turnKey:rootId}:e),
                msgToCommit:{...map.msgToCommit,...Object.fromEntries(messageIds.map(id=>[id,commitHash]))},
                msgToBaseCommit:{...map.msgToBaseCommit,...Object.fromEntries(messageIds.map(id=>[id,baseCommit]))}});
            return {commitHash,baseCommit,touchedFiles:result.touchedFiles};
        });
    }

    public async finalizeBinding(sessionId: string, tmpKey: string | undefined, finalMsgId: string, userMsgId?: string, options: FinalizeBindingOptions = {}): Promise<void> {
        if (!this.isEnabled()) return;
        if (!sessionId || !tmpKey || !finalMsgId) {
            this.logger(`finalizeBinding.skip | sessionId=${sessionId || 'null'} tmpKey=${tmpKey || 'null'} finalMsgId=${finalMsgId || 'null'}`);
            return;
        }
        const repo = await this.repoManager.resolveRepo(sessionId, tmpKey);
        await this.lockManager.withRepoLock(repo, this.logger, async () => {
            const map = await this.mapStore.loadSessionMap(sessionId, repo.repoId);
            const commitHash = map.tmpToCommit[tmpKey];
            if (!commitHash) {
                const alreadyBoundCommit = map.msgToCommit?.[finalMsgId];
                const alreadyBoundEntry = alreadyBoundCommit
                    ? map.entries.some((entry) => entry.commitHash === alreadyBoundCommit)
                    : false;
                if (alreadyBoundCommit && alreadyBoundEntry) {
                    this.logger(`finalizeBinding.noop | reason=already-bound sessionId=${sessionId} tmpKey=${tmpKey} finalMsgId=${finalMsgId} commitHash=${alreadyBoundCommit}`);
                    return;
                }
                if (options.allowNoCommitTerminal === true) {
                    this.logger(`finalizeBinding.noop | reason=no-commit-terminal sessionId=${sessionId} tmpKey=${tmpKey} finalMsgId=${finalMsgId}`);
                    return;
                }
                this.logger(`finalizeBinding.noop | reason=missing-tmpKey sessionId=${sessionId} tmpKey=${tmpKey}`);
                return;
            }
            let updated = this.mapStore.bindFinalMsg(map, tmpKey, finalMsgId);
            if (userMsgId) {
                updated.msgToCommit[userMsgId] = commitHash;
                const baseCommit = updated.tmpToBaseCommit?.[tmpKey];
                if (baseCommit) {
                    updated.msgToBaseCommit[userMsgId] = baseCommit;
                }
            }
            const entryFound = updated.entries.some((entry) => entry.tmpKey === tmpKey && entry.commitHash === commitHash);
            if (!entryFound) {
                this.logger(`finalizeBinding.orphan | sessionId=${sessionId} tmpKey=${tmpKey} finalMsgId=${finalMsgId}`);
            }
            updated = await this.foldContinuationOwnerCommit(sessionId, repo, updated, finalMsgId);
            await this.mapStore.saveSessionMap(sessionId, updated);
            this.logger(`finalizeBinding.ok | sessionId=${sessionId} tmpKey=${tmpKey} finalMsgId=${finalMsgId} commitHash=${commitHash}`);
        });
    }

    public async consolidateCurrentContinuationOwner(sessionId: string): Promise<void> {
        if (!this.isEnabled() || !sessionId) return;
        const repo = await this.repoManager.resolveRepo(sessionId, sessionId);
        await this.lockManager.withRepoLock(repo, this.logger, async () => {
            const map = await this.mapStore.loadSessionMap(sessionId, repo.repoId);
            const finalMsgId = map.continuation?.currentOwnerMsgId;
            if (!finalMsgId) {
                this.logger(`continuationFold.skip | sessionId=${sessionId} finalMsgId=null reason=missing-current-owner`);
                return;
            }
            const updated = await this.foldContinuationOwnerCommit(sessionId, repo, map, finalMsgId);
            if (updated !== map) {
                await this.mapStore.saveSessionMap(sessionId, updated);
                this.logger(`continuationFold.persisted | sessionId=${sessionId} currentOwner=${finalMsgId}`);
            }
        });
    }

    private async foldContinuationOwnerCommit(
        sessionId: string,
        repo: GitRepoRef,
        map: SessionMap,
        finalMsgId: string
    ): Promise<SessionMap> {
        const continuation = map.continuation;
        const currentOwnerMsgId = continuation?.currentOwnerMsgId ?? null;
        const predecessorOwnerMsgId = continuation?.predecessorOwnerMsgId ?? null;
        this.logger(
            `continuationFold.inspect | sessionId=${sessionId} finalMsgId=${finalMsgId} currentOwner=${currentOwnerMsgId || 'null'} predecessor=${predecessorOwnerMsgId || 'null'}`
        );
        if (!currentOwnerMsgId || currentOwnerMsgId !== finalMsgId || !predecessorOwnerMsgId) {
            this.logger(
                `continuationFold.skip | sessionId=${sessionId} finalMsgId=${finalMsgId} reason=owner-mismatch currentOwner=${currentOwnerMsgId || 'null'} predecessor=${predecessorOwnerMsgId || 'null'}`
            );
            return map;
        }

        const currentEntry = map.entries.find((entry: SessionEntry) => {
            const entryOwner = entry.finalAssistantMsgId || entry.assistantMsgId;
            return entryOwner === currentOwnerMsgId && typeof entry.turnKey === 'string' && entry.turnKey.startsWith('cont:');
        });
        if (!currentEntry) {
            this.logger(
                `continuationFold.skip | sessionId=${sessionId} finalMsgId=${finalMsgId} reason=missing-current-cont-entry`
            );
            return map;
        }

        const predecessorCommit = map.msgToCommit[predecessorOwnerMsgId];
        const currentCommit = map.msgToCommit[currentOwnerMsgId] || currentEntry.commitHash;
        if (!predecessorCommit || !currentCommit || predecessorCommit === currentCommit) {
            this.logger(
                `continuationFold.skip | sessionId=${sessionId} finalMsgId=${finalMsgId} reason=commit-preconditions predecessorCommit=${predecessorCommit || 'null'} currentCommit=${currentCommit || 'null'}`
            );
            return map;
        }

        const predecessorBaseCommit = map.msgToBaseCommit?.[predecessorOwnerMsgId] || await this.getCommitParent(repo, predecessorCommit);
        if (!predecessorBaseCommit) {
            this.logger(
                `continuationFold.skip | sessionId=${sessionId} finalMsgId=${finalMsgId} reason=missing-predecessor-base predecessor=${predecessorOwnerMsgId}`
            );
            return map;
        }

        const watchFiles = Array.isArray(continuation?.postFinalWatchEntries)
            ? continuation!.postFinalWatchEntries
                .filter((entry) => entry?.ownerMsgId === currentOwnerMsgId && typeof entry.filePath === 'string')
                .map((entry) => entry.filePath)
            : [];
        const fileSet = unique([
            ...this.getTouchedUnionForCommits(map, [predecessorCommit, currentCommit]),
            ...watchFiles
        ]);
        if (!fileSet.length) {
            this.logger(
                `continuationFold.skip | sessionId=${sessionId} finalMsgId=${finalMsgId} reason=empty-file-set`
            );
            return map;
        }

        const originalHead = map.headCommit || currentCommit;
        const originalBase = map.currentBaseCommit || currentCommit;
        const commitMessage = `opencode: ${currentEntry.turnKey || `cont:${sessionId}`} ${Date.now()}`;

        try {
            const treeResult = await runGit(repo, ['rev-parse', `${currentCommit}^{tree}`]);
            const currentTree = treeResult.stdout.trim();
            if (treeResult.code !== 0 || !currentTree) {
                this.logger(`continuationFold.fail | sessionId=${sessionId} stage=resolve-tree err=${treeResult.stderr.trim() || 'missing-tree'}`);
                return map;
            }

            const commitTreeResult = await runGit(
                repo,
                ['commit-tree', currentTree, '-p', predecessorBaseCommit, '-m', commitMessage],
                { commitIdentity: true }
            );
            const foldedCommit = commitTreeResult.stdout.trim();
            if (commitTreeResult.code !== 0 || !foldedCommit) {
                this.logger(`continuationFold.fail | sessionId=${sessionId} stage=create-commit-tree err=${commitTreeResult.stderr.trim() || 'missing-commit'}`);
                return map;
            }

            const moveHead = await runGit(repo, ['update-ref', 'HEAD', foldedCommit, originalHead]);
            if (moveHead.code !== 0) {
                this.logger(`continuationFold.fail | sessionId=${sessionId} stage=move-head err=${moveHead.stderr.trim()}`);
                return map;
            }

            const rewrittenEntries = map.entries
                .filter((entry: SessionEntry) => {
                    const entryOwner = entry.finalAssistantMsgId || entry.assistantMsgId;
                    return !(entryOwner === predecessorOwnerMsgId && entry.commitHash === predecessorCommit);
                })
                .map((entry: SessionEntry) => {
                    const entryOwner = entry.finalAssistantMsgId || entry.assistantMsgId;
                    if (entryOwner === currentOwnerMsgId && entry.commitHash === currentCommit) {
                        return {
                            ...entry,
                            commitHash: foldedCommit,
                            touchedFiles: fileSet,
                            timestamp: Date.now()
                        };
                    }
                    return entry;
                });

            const remappedMsgToCommit = { ...(map.msgToCommit || {}) };
            const remappedMsgToBaseCommit = { ...(map.msgToBaseCommit || {}) };
            for (const [msgId, commitHash] of Object.entries(map.msgToCommit || {})) {
                if (commitHash === predecessorCommit || commitHash === currentCommit) {
                    remappedMsgToCommit[msgId] = foldedCommit;
                    remappedMsgToBaseCommit[msgId] = predecessorBaseCommit;
                }
            }
            remappedMsgToCommit[currentOwnerMsgId] = foldedCommit;
            remappedMsgToBaseCommit[currentOwnerMsgId] = predecessorBaseCommit;

            const nextMap: SessionMap = {
                ...map,
                entries: rewrittenEntries,
                headCommit: foldedCommit,
                currentBaseCommit: foldedCommit,
                msgToCommit: remappedMsgToCommit,
                msgToBaseCommit: remappedMsgToBaseCommit,
            };
            this.logger(
                `continuationFold.ok | sessionId=${sessionId} predecessor=${predecessorOwnerMsgId} current=${currentOwnerMsgId} oldCurrentCommit=${currentCommit} foldedCommit=${foldedCommit} base=${predecessorBaseCommit} files=${fileSet.length} originalBase=${originalBase}`
            );
            return nextMap;
        } catch (error) {
            await runGit(repo, ['update-ref', 'HEAD', originalHead]);
            this.logger(`continuationFold.fail | sessionId=${sessionId} stage=exception err=${String(error)}`);
            return map;
        }
    }

    public async filterPromptFiles(sessionId:string,rootId:string,paths:string[]):Promise<string[]>{
        const files=normalizeTouchedFiles(this.workspaceRoot,paths);if(!files.length)return [];
        const repo=await this.repoManager.resolveRepo(sessionId,rootId);
        const result=await runGit(repo,['check-ignore','-z','--stdin'],{input:files.join('\0')+'\0'});
        if(result.code!==0&&result.code!==1)throw Error('Prompt Git ignore query failed');
        const ignored=new Set(result.stdout.split('\0').filter(Boolean));
        return files.filter(file=>!ignored.has(file));
    }
    private async filterSafeAddPaths(repo: GitRepoRef, paths: string[]): Promise<string[]> {
        const out: string[] = [];
        for (const filePath of paths) {
            if (!filePath) continue;
            const normalized = normalizeRepoPath(this.workspaceRoot, filePath);
            if (!normalized) continue;
            const base = path.basename(normalized).toLowerCase();
            // Windows reserved device names frequently surface as phantom entries.
            if (base === 'nul' || base === 'con' || base === 'prn' || /^com[1-9]$/.test(base) || /^lpt[1-9]$/.test(base)) {
                continue;
            }
            const absPath = path.join(this.workspaceRoot, normalized);
            try {
                const stat = await fs.promises.lstat(absPath);
                if (!stat.isFile() || stat.isSymbolicLink()) continue;
            } catch {
                continue;
            }
            out.push(normalized);
        }
        if (!out.length) return out;
        // One NUL-delimited stdin query avoids thousands of process launches and
        // preserves spaces/newlines in paths without a command-length limit.
        const ignoreResult = await runGit(repo, ['check-ignore', '-z', '--stdin'], { input: `${out.join('\0')}\0` });
        if (ignoreResult.code !== 0 && ignoreResult.code !== 1) {
            this.logger(`baseline.ignore.failed | code=${ignoreResult.code} stderr=${ignoreResult.stderr}`);
            return [];
        }
        const ignored = new Set(ignoreResult.stdout.split('\0').filter(Boolean));
        return out.filter(file => !ignored.has(file));
    }

    private getOrderedCommitsForMessages(
        map: { msgToCommit: Record<string, string>; entries: SessionEntry[] },
        messageIds: string[],
        fallbackCommit?: string
    ): string[] {
        const uniqueMsgIds = Array.isArray(messageIds)
            ? Array.from(new Set(messageIds.filter((id) => typeof id === 'string' && id.startsWith('msg_'))))
            : [];
        const commits = uniqueMsgIds
            .map((id) => map.msgToCommit[id])
            .filter((id): id is string => typeof id === 'string' && id.length > 0);
        for(const entry of map.entries)if(entry.promptOwned&&entry.turnKey&&uniqueMsgIds.includes(entry.turnKey))commits.push(entry.commitHash);
        if (!commits.length) {
            return fallbackCommit ? [fallbackCommit] : [];
        }
        const commitOrder = new Map<string, number>();
        for (let i = 0; i < map.entries.length; i++) {
            commitOrder.set(map.entries[i].commitHash, i);
        }
        return Array.from(new Set(commits)).sort(
            (a, b) => (commitOrder.get(a) ?? Number.MAX_SAFE_INTEGER) - (commitOrder.get(b) ?? Number.MAX_SAFE_INTEGER)
        );
    }

    private getTouchedUnionForCommits(map: { entries: SessionEntry[] }, commits: string[]): string[] {
        if (!Array.isArray(commits) || !commits.length) return [];
        const commitSet = new Set(commits);
        const paths: string[] = [];
        for (const entry of map.entries) {
            if (!commitSet.has(entry.commitHash)) continue;
            paths.push(...(entry.touchedFiles || []));
        }
        return unique(paths);
    }

    private async getCommitParent(repo: GitRepoRef, commitHash: string): Promise<string | null> {
        const result = await runGit(repo, ['rev-list', '--parents', '-n', '1', commitHash]);
        const [head, parent] = result.stdout.trim().split(/\s+/);
        if (result.code !== 0 || !head || head !== commitHash) throw Error('Git checkpoint ancestry unavailable');
        return parent || null;
    }

    private async computeFileSet(repo: GitRepoRef, targetCommit: string, headCommit: string, touchedUnion: string[]): Promise<string[]> {
        const diffResult = await runGit(repo, ['diff', '--name-only', '--no-renames', '-z', `${targetCommit}..${headCommit}`]);
        if (diffResult.code !== 0) throw Error('Undo checkpoint comparison failed');
        const diffPaths = diffResult.stdout
            .split(/\0|\r?\n/)
            .map((line) => line.trim())
            .filter((line) => Boolean(line));
        const fileSet = unique([...diffPaths, ...touchedUnion]);
        this.logger(`fileSet | changed=${diffPaths.length} touched=${touchedUnion.length} total=${fileSet.length}`);
        return fileSet;
    }

    /** A missing tree or a failed read must never authorize deleting a file. */
    private async checkpointFiles(repo: GitRepoRef, commit: string, files: string[]): Promise<Set<string>> {
        for (const file of files) {
            if (normalizeRepoPath(repo.workTree, file) !== file) throw Error('Invalid checkpoint path: ' + file);
            let dir = repo.workTree;
            for (const part of file.split('/').slice(0,-1)) {
                dir = path.join(dir, part);
                const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
                if (stat && !stat.isDirectory()) throw Error('Invalid checkpoint directory: ' + dir);
            }
        }
        const result = await runGit(repo, ['ls-tree','-z',commit], {paths:files});
        if (result.code !== 0) throw Error('Git checkpoint unavailable: ' + commit);
        const requested = new Set(files), present = new Set<string>();
        for (const entry of result.stdout.split('\0').filter(Boolean)) {
            const split = entry.indexOf('\t'), file = entry.slice(split + 1);
            if (!/^100(644|755) blob /.test(entry) || split < 0 || !requested.has(file)) {
                throw Error('Unexpected checkpoint entry: ' + file);
            }
            present.add(file);
        }
        return present;
    }

    private async ensureWorkspaceMatchesCommit(repo: GitRepoRef, commit: string, fileSet: string[], includeDiff = false): Promise<ConflictInfo[]> {
        const conflicts: ConflictInfo[] = [];
        const present = await this.checkpointFiles(repo, commit, fileSet);
        for (const filePath of fileSet) {
            const existsInCommit = present.has(filePath);
            const absPath = path.join(repo.workTree, filePath);
            const existsInWorkspace = fs.existsSync(absPath);
            if (!existsInCommit && existsInWorkspace) {
                conflicts.push({ path: filePath });
                continue;
            }
            if (existsInCommit) {
                const diff = await runGit(repo, ['diff', '--name-only', commit], { paths: [filePath] });
                if (diff.code !== 0) throw new Error(`Workspace verification failed for ${filePath}`);
                if (diff.stdout.trim()) {
                    let diffText = '';
                    if (includeDiff) {
                        const fullDiff = await runGit(repo, ['diff', commit], { paths: [filePath] });
                        diffText = fullDiff.stdout || '';
                    }
                    conflicts.push({ path: filePath, diffText });
                }
            }
        }
        return conflicts;
    }

    private async applyCheckoutToCommit(repo: GitRepoRef, commit: string, fileSet: string[]): Promise<{ deleted: string[]; checkedOut: string[] }> {
        const deleted: string[] = [];
        const checkedOut: string[] = [];
        const present = await this.checkpointFiles(repo, commit, fileSet);
        for (const filePath of fileSet) {
            const existsInCommit = present.has(filePath);
            if (existsInCommit) {
                // runGit owns the path separator when paths are supplied.
                const checkout = await runGit(repo, ['checkout', commit], { paths: [filePath] });
                if (checkout.code !== 0) throw new Error(`Restore checkout failed for ${filePath}`);
                checkedOut.push(filePath);
                continue;
            }
            const removal = await runGit(repo, ['rm', '-f', '--ignore-unmatch'], { paths: [filePath] });
            if (removal.code !== 0) throw Error('Restore removal failed for '+filePath);
            const absPath = path.join(repo.workTree, filePath);
            if (fs.existsSync(absPath)) {
                try {
                    await fs.promises.unlink(absPath);
                } catch {
                    // ignore
                }
            }
            deleted.push(filePath);
        }
        const remaining = await this.ensureWorkspaceMatchesCommit(repo, commit, fileSet, false);
        if (remaining.length) throw new Error(`Restore verification failed for ${remaining.map(item => item.path).join(', ')}`);
        return { deleted, checkedOut };
    }

    private async applyWorkspaceToTargetCommit(
        repo: GitRepoRef,
        fileSet: string[],
        targetCommit: string,
        mode: 'undo' | 'restore',
        options?: { forceOverride?: boolean }
    ): Promise<{ conflicts: ConflictInfo[]; touchedFiles: string[] }>
    {
        const conflicts: ConflictInfo[] = [];
        const touchedFiles: string[] = [];
        const forceOverride = options?.forceOverride === true;

        const present = await this.checkpointFiles(repo, targetCommit, fileSet);
        for (const filePath of fileSet) {
            const absPath = path.join(repo.workTree, filePath);
            const existsInTarget = present.has(filePath);
            const localExists = fs.existsSync(absPath);
            const tracked = (await runGit(repo, ['ls-files', '--error-unmatch'], { paths: [filePath] })).code === 0;
            const untrackedConflict = localExists && !tracked;

            let action = 'skip';
            let reason = 'none';

            if (existsInTarget) {
                if (untrackedConflict && !forceOverride) {
                    action = 'skip';
                    reason = 'existing-untracked-conflict';
                    conflicts.push({ path: filePath, expectedExists: true, currentExists: localExists });
                } else {
                    const checkoutResult = await runGit(repo, ['checkout', targetCommit], { paths: [filePath] });
                    if (checkoutResult.code === 0) {
                        action = 'restore';
                        touchedFiles.push(filePath);
                    } else {
                        action = 'skip';
                        reason = 'io-error';
                        conflicts.push({ path: filePath, expectedExists: true, currentExists: localExists });
                    }
                }
            } else {
                if (untrackedConflict && !forceOverride) {
                    action = 'skip';
                    reason = 'local-untracked-protect';
                    conflicts.push({ path: filePath, expectedExists: false, currentExists: localExists });
                } else {
                    const rmResult = await runGit(repo, ['rm', '-f', '--ignore-unmatch'], { paths: [filePath] });
                    if (rmResult.code === 0 && fs.existsSync(absPath)) {
                        try {
                            await fs.promises.unlink(absPath);
                        } catch {
                            // ignore
                        }
                    }
                    if (rmResult.code === 0 && !fs.existsSync(absPath)) {
                        action = 'delete';
                        touchedFiles.push(filePath);
                    } else {
                        action = 'skip';
                        reason = 'io-error';
                        conflicts.push({ path: filePath, expectedExists: false, currentExists: localExists });
                    }
                }
            }

            this.logger(`${mode}.plan | path=${filePath} | targetCommit=${targetCommit} | existsInTarget=${String(existsInTarget)} | localExists=${String(localExists)} | tracked=${String(tracked)} | action=${action} | reason=${reason}`);
        }

        return { conflicts, touchedFiles };
    }

    public async forceRestore(sessionId: string, restoreCommit: string, fileSet: string[], ownershipCommits?: string[]): Promise<RestoreResult> {
        if (!this.isEnabled()) {
            return { conflicts: [], touchedFiles: [], applied: false };
        }
        const repo = await this.repoManager.resolveRepo(sessionId, restoreCommit);
        return this.lockManager.withRepoLock(repo, this.logger, async () => {
            this.logger(`forceRestore.start | sessionId=${sessionId} restoreCommit=${restoreCommit} fileSet=${fileSet.length}`);
            const map=await this.mapStore.loadSessionMap(sessionId,repo.repoId);
            if (!fileSet.length) {
                const restored=ownershipCommits?.length?ownershipCommits:[restoreCommit];
                await this.mapStore.saveSessionMap(sessionId,{...map,revertedCommitHashes:(map.revertedCommitHashes||[]).filter(c=>!restored.includes(c))});
                return { conflicts: [], touchedFiles: [], applied: true };
            }
            const ownershipConflicts=this.promptRestoreConflicts(map,fileSet,ownershipCommits?.length?ownershipCommits:[restoreCommit]);if(ownershipConflicts.length)return {conflicts:ownershipConflicts,touchedFiles:[],applied:false};
            const applied = await this.applyCheckoutToCommit(repo, restoreCommit, fileSet);
            this.logger(`forceRestore.apply | sessionId=${sessionId} deleted=${applied.deleted.length} checkedOut=${applied.checkedOut.length}`);
            const promptOwned=map.entries.some(e=>e.promptOwned&&e.touchedFiles.some(f=>fileSet.includes(f)));
            const actual=promptOwned?await this.checkpointPromptWorkspace(repo,fileSet):restoreCommit;
            const restoredCommits=ownershipCommits?.length?ownershipCommits:[restoreCommit];
            const updated = { ...map, revertedCommitHashes:(map.revertedCommitHashes||[]).filter(c=>!restoredCommits.includes(c)), currentBaseCommit: actual,...(promptOwned?{headCommit:actual}:{}) };
            await this.mapStore.saveSessionMap(sessionId, updated);
            return { conflicts: [], touchedFiles: [...applied.checkedOut, ...applied.deleted], applied: true };
        });
    }

    private collectTouchedUnion(map: { entries: SessionEntry[] }, startCommit: string, headCommit: string): string[] {
        const startIndex = map.entries.findIndex((entry) => entry.commitHash === startCommit);
        const endIndex = map.entries.findIndex((entry) => entry.commitHash === headCommit);
        if (startIndex < 0 || endIndex < 0 || endIndex < startIndex) return [];
        const slice = map.entries.slice(startIndex, endIndex + 1);
        const paths = slice.flatMap((entry) => entry.touchedFiles || []);
        return unique(paths);
    }

    private async filterTrackedFiles(repo: GitRepoRef, fileSet: string[]): Promise<string[]> {
        const before = fileSet.length;
        const tracked: string[] = [];
        for (const filePath of fileSet) {
            const result = await runGit(repo, ['ls-files', '--error-unmatch'], { paths: [filePath] });
            if (result.code === 0) {
                tracked.push(filePath);
            } else {
                this.logger(`skipped-untracked | path=${filePath}`);
            }
        }
        this.logger(`fileSet.filter | before=${before} after=${tracked.length}`);
        return tracked;
    }

    private resolveMappedMsgId(
        map: { msgToCommit: Record<string, string> },
        targetMsgId: string,
        candidateMsgIds: string[],
        direction: 'forward' | 'backward'
    ): { msgId: string; commitHash: string } | null {
        const directCommit = map.msgToCommit[targetMsgId];
        if (directCommit) {
            return { msgId: targetMsgId, commitHash: directCommit };
        }

        const normalizedCandidates = unique(
            (Array.isArray(candidateMsgIds) ? candidateMsgIds : [])
                .filter((id) => typeof id === 'string' && id.startsWith('msg_'))
        );
        if (!normalizedCandidates.length) {
            return null;
        }

        const index = normalizedCandidates.indexOf(targetMsgId);
        if (index >= 0) {
            if (direction === 'forward') {
                for (let i = index + 1; i < normalizedCandidates.length; i++) {
                    const msgId = normalizedCandidates[i];
                    const commitHash = map.msgToCommit[msgId];
                    if (commitHash) {
                        return { msgId, commitHash };
                    }
                }
            } else {
                for (let i = index - 1; i >= 0; i--) {
                    const msgId = normalizedCandidates[i];
                    const commitHash = map.msgToCommit[msgId];
                    if (commitHash) {
                        return { msgId, commitHash };
                    }
                }
            }
        }

        const iterate = direction === 'forward'
            ? normalizedCandidates
            : [...normalizedCandidates].reverse();
        for (const msgId of iterate) {
            const commitHash = map.msgToCommit[msgId];
            if (commitHash) {
                return { msgId, commitHash };
            }
        }

        return null;
    }

    public async undoFromMessage(sessionId: string, startMsgId: string, messageIds: string[] = [], force = false): Promise<UndoResult> {
        if (!this.isEnabled()) {
            return { conflicts: [], touchedFiles: [], applied: false, reason: 'git-disabled' };
        }
        const repo = await this.repoManager.resolveRepo(sessionId, startMsgId);
        return this.lockManager.withRepoLock(repo, this.logger, async () => {
            this.logger(`undo.start | sessionId=${sessionId} startMsgId=${startMsgId}`);
            const map = await this.mapStore.loadSessionMap(sessionId, repo.repoId);
            if([startMsgId,...messageIds].some(id=>map.pendingPromptChanges?.includes(id)))return {conflicts:[],touchedFiles:[],applied:false,reason:'background-prompt-changes-pending'};
            if([startMsgId,...messageIds].some(id=>map.uncheckpointedPromptChanges?.includes(id)))return {conflicts:[],touchedFiles:[],applied:false,reason:'prompt-checkpoint-unavailable'};
            const shared=unique([startMsgId,...messageIds].flatMap(id=>map.blockedUndo?.[id]||[]));
            if(shared.length)return {conflicts:shared.map(path=>({path})),touchedFiles:[],applied:false,reason:'shared-prompt-file-ownership'};
            let startCommit = map.msgToCommit[startMsgId];
            let effectiveStartMsgId = startMsgId;
            if (!startCommit) {
                const resolvedOwnerMsgId = resolveCurrentOwnerMsgId(map, startMsgId);
                if (resolvedOwnerMsgId && resolvedOwnerMsgId !== startMsgId) {
                    const resolvedCommit = map.msgToCommit[resolvedOwnerMsgId];
                    if (resolvedCommit) {
                        startCommit = resolvedCommit;
                        effectiveStartMsgId = resolvedOwnerMsgId;
                        this.logger(
                            `undo.owner-resolver | sessionId=${sessionId} requestedMsgId=${startMsgId} ` +
                            `resolvedMsgId=${effectiveStartMsgId} commit=${startCommit}`
                        );
                    }
                }
            }
            if (!startCommit) {
                const fallback = this.resolveMappedMsgId(map, startMsgId, messageIds, 'forward');
                if (fallback) {
                    startCommit = fallback.commitHash;
                    effectiveStartMsgId = fallback.msgId;
                    this.logger(
                        `undo.fallback | reason=missing-startCommit sessionId=${sessionId} fromMsgId=${startMsgId} ` +
                        `toMsgId=${effectiveStartMsgId} commit=${startCommit}`
                    );
                }
            }
            if (!startCommit) {
                this.logger(`COMMIT_CHAIN_FAIL | stage=undo.resolve-start-commit | sessionId=${sessionId} startMsgId=${startMsgId}`);
                this.logger(`undo.missing | reason=missing-startCommit sessionId=${sessionId} startMsgId=${startMsgId}`);
                return { conflicts: [], touchedFiles: [], applied: false, reason: 'missing-startCommit' };
            }
            const headCommit = map.headCommit;
            if (!headCommit) {
                this.logger(`COMMIT_CHAIN_FAIL | stage=undo.resolve-head-commit | sessionId=${sessionId}`);
                this.logger(`undo.missing | reason=missing-headCommit sessionId=${sessionId}`);
                return { conflicts: [], touchedFiles: [], applied: false, reason: 'missing-headCommit' };
            }
            const baseCommit = map.currentBaseCommit || headCommit;
            const preUndoBaseCommit = baseCommit;
            const messageBaseCommit = map.msgToBaseCommit?.[effectiveStartMsgId];
            let targetCommit = messageBaseCommit || (await this.getCommitParent(repo, startCommit)) || EMPTY_TREE_HASH;
            if (!messageBaseCommit && targetCommit === EMPTY_TREE_HASH) {
                this.logger(`undo.target.no-parent | sessionId=${sessionId} startCommit=${startCommit}`);
            }
            const orderedCommits = this.getOrderedCommitsForMessages(map, messageIds, startCommit);
            const sequential = map.entries.some(e => e.undoPolicy === 'reported-sequential' && orderedCommits.includes(e.commitHash));
            if (sequential) {
                const firstIndex = map.entries.findIndex(e => orderedCommits.includes(e.commitHash));
                if (map.entries.slice(firstIndex).some(e => !orderedCommits.includes(e.commitHash) && !map.revertedCommitHashes?.includes(e.commitHash))) {
                    return {conflicts:[],touchedFiles:[],applied:false,reason:'newer-checkpoint-outside-range'};
                }
            }
            const revertedCommitHashes = unique([...(map.revertedCommitHashes || []), ...orderedCommits]);
            const firstCommit = orderedCommits[0] || startCommit;
            const promptOwned=map.entries.some(e=>e.promptOwned&&orderedCommits.includes(e.commitHash));
            if(!promptOwned&&map.pendingPromptChanges?.length)return {conflicts:[],touchedFiles:[],applied:false,reason:'background-prompt-changes-pending'};
            if(promptOwned&&firstCommit!==startCommit)targetCommit=await this.getCommitParent(repo,firstCommit)||EMPTY_TREE_HASH;
            const touchedUnion = this.getTouchedUnionForCommits(map, orderedCommits);
            const fileSet = await this.computeFileSet(repo, targetCommit, firstCommit, touchedUnion);
            this.logger(`fileSet.beforeApply | size=${fileSet.length}`);
            if (!fileSet.length) {
                if (sequential) await this.mapStore.saveSessionMap(sessionId,{...map,revertedCommitHashes});
                return { conflicts: [], touchedFiles: [], applied: true, reason: 'no-file-set', startCommit, startCommits: orderedCommits, restoreCommit: preUndoBaseCommit, undoTargetCommit: targetCommit, fileSet };
            }
            const conflicts = force ? [] : await this.ensureWorkspaceMatchesCommit(repo, baseCommit, fileSet);
            this.logger(`precheck | commit=${baseCommit} fileSet=${fileSet.length} conflicts=${conflicts.length}`);
            if (conflicts.length) {
                return { conflicts, touchedFiles: [], applied: false, reason: 'precheck-conflict', startCommit, startCommits: [startCommit], restoreCommit: preUndoBaseCommit, undoTargetCommit: targetCommit, fileSet };
            }
            const applyResult = await this.applyWorkspaceToTargetCommit(repo, fileSet, targetCommit, 'undo', { forceOverride: force });
            if (applyResult.conflicts.length) {
                return { conflicts: applyResult.conflicts, touchedFiles: [], applied: false, reason: 'apply-conflict', startCommit, startCommits: [startCommit], restoreCommit: preUndoBaseCommit, undoTargetCommit: targetCommit, fileSet };
            }
            // A/B may finish in the reverse order of their bubbles. Keep an
            // aggregate checkpoint of the actual workspace after selective Undo.
            const actualTarget=promptOwned?await this.checkpointPromptWorkspace(repo,fileSet):targetCommit;
            const updated = { ...map, revertedCommitHashes, currentBaseCommit: actualTarget,...(promptOwned?{headCommit:actualTarget}:{}) };
            await this.mapStore.saveSessionMap(sessionId, updated);
            return {
                conflicts: applyResult.conflicts,
                touchedFiles: applyResult.touchedFiles,
                applied: true,
                reason: 'ok',
                startCommit,
                startCommits: orderedCommits,
                restoreCommit: preUndoBaseCommit,
                undoTargetCommit: actualTarget,
                fileSet
            };
        });
    }

    private async checkpointPromptWorkspace(repo:GitRepoRef,files:string[]):Promise<string>{
        const run=async(args:string[],paths?:string[])=>{const r=await runGit(repo,args,{paths,commitIdentity:true});if(r.code!==0)throw Error(`Prompt checkpoint failed: ${r.stderr}`);return r.stdout.trim();};
        await run(['read-tree','HEAD']);
        await run(['add','-A'],files);
        if(await run(['diff','--cached','--name-only']))await run(['commit','-m','opencode: prompt workspace checkpoint']);
        return run(['rev-parse','HEAD']);
    }
    private promptRestoreConflicts(map: SessionMap, files: string[], commits: string[]): ConflictInfo[] {
        const ownedEntries = map.entries.filter(e => e.promptOwned && commits.includes(e.commitHash));
        const scoped = commits.length > 0 && commits.every(commit => ownedEntries.some(e => e.commitHash === commit)) &&
            files.every(file => ownedEntries.some(e => e.touchedFiles.includes(file)));
        const reported = scoped && ownedEntries.every(e => e.undoPolicy === 'reported-sequential');
        const belongs = (id: string) => commits.includes(map.msgToCommit[id]) ||
            map.entries.some(e => commits.includes(e.commitHash) && (e.turnKey === id || e.assistantMsgId === id));
        const pending = map.pendingPromptChanges?.some(id => !scoped || belongs(id));
        const unknown = map.uncheckpointedPromptChanges?.some(id => (!scoped || belongs(id)) && !map.blockedUndo?.[id]?.length);
        if (reported && !pending && !map.uncheckpointedPromptChanges?.some(belongs)) return [];
        const shared = new Set(Object.values(map.blockedUndo || {}).flat());
        return files.filter(file => pending || unknown || shared.has(file)).map(path => ({
            path, diffText: 'Prompt file ownership is pending or shared; independent restore is unavailable.'
        }));
    }

    public async restoreAll(sessionId: string, restoreCommit: string, fileSet: string[], undoTargetCommit: string, ownershipCommits?: string[]): Promise<RestoreResult> {
        if (!this.isEnabled()) {
            return { conflicts: [], touchedFiles: [], applied: false };
        }
        const repo = await this.repoManager.resolveRepo(sessionId, restoreCommit);
        return this.lockManager.withRepoLock(repo, this.logger, async () => {
            this.logger(`restore.start | sessionId=${sessionId} restoreCommit=${restoreCommit} fileSet=${fileSet.length}`);
            const map=await this.mapStore.loadSessionMap(sessionId,repo.repoId);
            if (!fileSet.length) {
                const restored=ownershipCommits?.length?ownershipCommits:[restoreCommit];
                await this.mapStore.saveSessionMap(sessionId,{...map,revertedCommitHashes:(map.revertedCommitHashes||[]).filter(c=>!restored.includes(c))});
                return { conflicts: [], touchedFiles: [], applied: true };
            }
            const ownershipConflicts=this.promptRestoreConflicts(map,fileSet,ownershipCommits?.length?ownershipCommits:[restoreCommit]);if(ownershipConflicts.length)return {conflicts:ownershipConflicts,touchedFiles:[],applied:false};
            const conflicts = await this.ensureWorkspaceMatchesCommit(repo, undoTargetCommit, fileSet);
            this.logger(`precheck | commit=${undoTargetCommit} fileSet=${fileSet.length} conflicts=${conflicts.length}`);
            if (conflicts.length) {
                return { conflicts, touchedFiles: [], applied: false };
            }
            const applied = await this.applyCheckoutToCommit(repo, restoreCommit, fileSet);
            this.logger(`restore.apply | sessionId=${sessionId} deleted=${applied.deleted.length} checkedOut=${applied.checkedOut.length}`);
            const promptOwned=map.entries.some(e=>e.promptOwned&&e.touchedFiles.some(f=>fileSet.includes(f)));
            const actual=promptOwned?await this.checkpointPromptWorkspace(repo,fileSet):restoreCommit;
            const restoredCommits=ownershipCommits?.length?ownershipCommits:[restoreCommit];
            const updated = { ...map, revertedCommitHashes:(map.revertedCommitHashes||[]).filter(c=>!restoredCommits.includes(c)), currentBaseCommit: actual,...(promptOwned?{headCommit:actual}:{}) };
            await this.mapStore.saveSessionMap(sessionId, updated);
            return { conflicts: [], touchedFiles: [...applied.checkedOut, ...applied.deleted], applied: true };
        });
    }

    public async restoreToMessage(sessionId: string, msgId: string, messageIds: string[] = [], force = false): Promise<RestoreResult> {
        if (!this.isEnabled()) {
            return { conflicts: [], touchedFiles: [], applied: false };
        }
        const repo = await this.repoManager.resolveRepo(sessionId, msgId);
        return this.lockManager.withRepoLock(repo, this.logger, async () => {
            const map = await this.mapStore.loadSessionMap(sessionId, repo.repoId);
            // Undo and Restore must see the same history, including earlier
            // commits when an append advances the root's latest binding.
            const orderedCommits = this.getOrderedCommitsForMessages(map, messageIds);
            let restoreCommit = orderedCommits.length ? orderedCommits[orderedCommits.length - 1] : map.msgToCommit[msgId];
            let effectiveMsgId = msgId;
            if (!restoreCommit) {
                const resolvedOwnerMsgId = resolveCurrentOwnerMsgId(map, msgId);
                if (resolvedOwnerMsgId && resolvedOwnerMsgId !== msgId) {
                    const resolvedCommit = map.msgToCommit[resolvedOwnerMsgId];
                    if (resolvedCommit) {
                        restoreCommit = resolvedCommit;
                        effectiveMsgId = resolvedOwnerMsgId;
                        this.logger(
                            `restore.owner-resolver | sessionId=${sessionId} requestedMsgId=${msgId} ` +
                            `resolvedMsgId=${effectiveMsgId} commit=${restoreCommit}`
                        );
                    }
                }
            }
            if (!restoreCommit) {
                const fallback = this.resolveMappedMsgId(map, msgId, messageIds, 'backward');
                if (fallback) {
                    restoreCommit = fallback.commitHash;
                    effectiveMsgId = fallback.msgId;
                    this.logger(
                        `restore.fallback | reason=missing-commit sessionId=${sessionId} fromMsgId=${msgId} ` +
                        `toMsgId=${effectiveMsgId} commit=${restoreCommit}`
                    );
                }
            }
            if (!restoreCommit) {
                this.logger(`COMMIT_CHAIN_FAIL | stage=restore.resolve-commit | sessionId=${sessionId} msgId=${msgId}`);
                this.logger(`restore.missing | reason=missing-commit sessionId=${sessionId} msgId=${msgId}`);
                return { conflicts: [], touchedFiles: [], applied: false };
            }
            const effectiveOrderedCommits = orderedCommits.length ? orderedCommits : [restoreCommit];
            this.logger(
                `restore.trace | sessionId=${sessionId} inputMsgId=${msgId} effectiveMsgId=${effectiveMsgId} ` +
                `messageCount=${new Set(messageIds).size} orderedCommits=${effectiveOrderedCommits.join(',')} chosenRestoreCommit=${restoreCommit}`
            );

            const firstCommit = effectiveOrderedCommits[0];
            const parent = await this.getCommitParent(repo, firstCommit);
            const baseCommit = parent || map.baselineCommit || firstCommit;
            const precheckCommit = map.currentBaseCommit || baseCommit;

            let fileSet: string[] = [];
            for (const commitHash of effectiveOrderedCommits) {
                const parentCommit = await this.getCommitParent(repo, commitHash);
                if (parentCommit) {
                    const diffResult = await runGit(repo, ['diff', '--name-only', '--no-renames', '-z', `${parentCommit}..${commitHash}`]);
                    if (diffResult.code !== 0) throw Error('Restore checkpoint comparison failed');
                    const paths = diffResult.stdout
                        .split(/\0|\r?\n/)
                        .map((line) => line.trim())
                        .filter((line) => Boolean(line));
                    fileSet.push(...paths);
                } else {
                    const diffResult = await runGit(repo, ['diff', '--name-only', '--no-renames', '-z', commitHash]);
                    if (diffResult.code !== 0) throw Error('Restore checkpoint comparison failed');
                    const paths = diffResult.stdout
                        .split(/\0|\r?\n/)
                        .map((line) => line.trim())
                        .filter((line) => Boolean(line));
                    fileSet.push(...paths);
                }
            }
            fileSet = unique(fileSet);
            const ownershipConflicts=this.promptRestoreConflicts(map,fileSet,effectiveOrderedCommits);if(ownershipConflicts.length)return {conflicts:ownershipConflicts,touchedFiles:[],applied:false};
            this.logger(`restore.trace.files | sessionId=${sessionId} chosenRestoreCommit=${restoreCommit} fileSet=${fileSet.join(',')}`);
            this.logger(`fileSet.beforeApply | size=${fileSet.length}`);
            if (!fileSet.length) {
                await this.mapStore.saveSessionMap(sessionId,{...map,revertedCommitHashes:(map.revertedCommitHashes||[]).filter(c=>!effectiveOrderedCommits.includes(c))});
                return { conflicts: [], touchedFiles: [], applied: true };
            }
            const conflicts = force ? [] : await this.ensureWorkspaceMatchesCommit(repo, precheckCommit, fileSet, true);
            this.logger(`precheck | commit=${precheckCommit} fileSet=${fileSet.length} conflicts=${conflicts.length}`);
            if (conflicts.length) {
                return { conflicts, touchedFiles: [], applied: false };
            }
            const applyResult = await this.applyWorkspaceToTargetCommit(repo, fileSet, restoreCommit, 'restore', { forceOverride: force });
            if (applyResult.conflicts.length) {
                return { conflicts: applyResult.conflicts, touchedFiles: [], applied: false };
            }
            const promptOwned=map.entries.some(e=>e.promptOwned&&effectiveOrderedCommits.includes(e.commitHash));
            const actual=promptOwned?await this.checkpointPromptWorkspace(repo,fileSet):restoreCommit;
            const updated = { ...map, revertedCommitHashes:(map.revertedCommitHashes||[]).filter(c=>!effectiveOrderedCommits.includes(c)), currentBaseCommit: actual,...(promptOwned?{headCommit:actual}:{}) };
            await this.mapStore.saveSessionMap(sessionId, updated);
            return { conflicts: applyResult.conflicts, touchedFiles: applyResult.touchedFiles, applied: true };
        });
    }
}
