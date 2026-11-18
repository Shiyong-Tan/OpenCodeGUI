import * as fs from 'fs';
import * as path from 'path';
import { SnapshotStore } from '../history/SnapshotStore';
import { appendGoalReply, preserveGoalReplySuffix } from '../goal/GoalReplySnapshot';
import type { GoalReply } from '../goal/GoalReplyProtocol';
const base = path.resolve('.lab/goal/snapshot-tests');
let root: string;
beforeEach(() => { fs.mkdirSync(base, { recursive: true }); root = fs.mkdtempSync(path.join(base, 'case-')); });
afterEach(() => {
    if (!path.resolve(root).startsWith(base + path.sep)) throw new Error('Fixture escaped test directory');
    fs.rmSync(root, { recursive: true, force: true });
});
const reply: GoalReply = { sessionId: 'ses_A', goalId: 'goal_A', rootId: 'msg_root', id: 'msg_final', parentId: 'msg_report',
    text: 'Genuine final report', createdAt: 2000, observedAt: 4000, closed: true, completedAt: 3000,
    precedingIds: ['msg_root', 'msg_old', 'msg_report', 'msg_final', 'msg_idle'], version: 'a'.repeat(64) };
const snapshot = () => ({ sessionId: 'ses_A', sessionData: { messages: [{ id: 'msg_root', role: 'user', text: 'Goal' },
    { id: 'msg_old', role: 'assistant', text: 'Old sealed reply' }], meta: { timelineMessageIds: ['msg_root', 'msg_old'] }, segments: [] } });
const store = () => new SnapshotStore({ getDirectory: () => root, ensureDir: async () => undefined, preserveBeforeWrite: preserveGoalReplySuffix });
test('Goal final and concurrent stale normal writes serialize, retain the final and reload equivalently', async () => {
    const s = store(); await s.writeAtomic('ses_A', snapshot());
    await Promise.all([s.updateAtomic('ses_A', current => appendGoalReply(current, reply)), s.writeAtomic('ses_A', snapshot())]);
    const fresh = await store().read('ses_A');
    expect(fresh!.obj.sessionData.messages.map((m: { text: string }) => m.text)).toEqual(['Goal', 'Old sealed reply', 'Genuine final report']);
    expect(fresh!.obj.sessionData.meta.timelineMessageIds).toEqual(['msg_root', 'msg_old', 'msg_final']);
    expect(fs.existsSync(path.join(root, 'ses_A.json.tmp'))).toBe(false);
});
test('a failed export leaves the committed prefix readable and a later Goal append still succeeds', async () => {
    const s = store(); await s.writeAtomic('ses_A', snapshot());
    await expect(s.updateAtomic('ses_A', () => { throw new Error('Export failed'); })).rejects.toThrow('Export failed');
    expect((await s.read('ses_A'))!.obj.sessionData.messages).toHaveLength(2);
    await s.updateAtomic('ses_A', current => appendGoalReply(current, reply));
    expect((await s.read('ses_A'))!.obj.sessionData.messages.at(-1).text).toBe('Genuine final report');
});
