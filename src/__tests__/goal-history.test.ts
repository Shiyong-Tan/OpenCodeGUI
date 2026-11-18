import { GoalHistoryReader } from '../goal/GoalHistory';
import { parseGoalHistory, retainGoalHistory } from '../goal/GoalHistoryProtocol';
import { preserveGoalReplySuffix } from '../goal/GoalReplySnapshot';
import { SnapshotStore } from '../history/SnapshotStore';
import type { V2Backend } from '../transport/protocol/V2Backend';
import * as fs from 'fs';
import * as path from 'path';
const proof = { sessionId: 'ses_A', id: 'msg_resume', goalId: 'goal_A', kind: 'resume' as const };
test('only native synthetic Goal identity classifies controls; matching ordinary text and foreign sessions do not', async () => {
    const reader = new GoalHistoryReader(), message = jest.fn(async (_s: string, id: string) => ({
        sessionId: id === 'msg_foreign' ? 'ses_B' : 'ses_A', id, kind: id === 'msg_manual' ? 'user' : 'synthetic',
        native: { text: '/goal resume', metadata: { source: 'goal', goalID: 'goal_A' }, ...(id === 'msg_root' ? { description: 'Goal: work' } : {}) } }));
    const backend = { sessions: { message } } as unknown as V2Backend;
    const identities = await reader.read(backend, 'ses_A', ['msg_root','msg_resume','msg_manual','msg_foreign']);
    expect(identities).toEqual(expect.arrayContaining([proof, { ...proof, id: 'msg_root', kind: 'root' }])); expect(identities).toHaveLength(2);
    await reader.read(backend, 'ses_A', ['msg_root','msg_resume','msg_manual']); expect(message).toHaveBeenCalledTimes(4);
    reader.clear(); await reader.read(backend, 'ses_A', ['msg_resume']); expect(message).toHaveBeenCalledTimes(5);
});
test('snapshot-only restoration retains verified controls through stale writes without changing sealed records or undo', async () => {
    const base = path.resolve('.lab/goal/snapshot-tests'); fs.mkdirSync(base, { recursive: true }); const directory = fs.mkdtempSync(path.join(base,'history-'));
    try {
        const make = () => new SnapshotStore({ getDirectory: () => directory, ensureDir: async () => {}, preserveBeforeWrite: preserveGoalReplySuffix });
        const messages = Object.freeze([{ id: 'msg_resume', role: 'user', text: '/goal resume' }, { id: 'msg_manual', role: 'user', text: '/goal resume' }]);
        const snapshot = { sessionId: 'ses_A', sessionData: { messages, meta: { timelineMessageIds: ['msg_resume','msg_manual'] }, segments: [{ stableId: 'undo-old' }] } };
        const next = retainGoalHistory(snapshot, 'ses_A', [proof]) as typeof snapshot;
        expect(next.sessionData.messages).toBe(messages); expect(next.sessionData.segments).toBe(snapshot.sessionData.segments);
        const store = make(); await store.writeAtomic('ses_A', snapshot);
        await store.updateAtomic('ses_A', old => retainGoalHistory(old,'ses_A',[proof])); await store.writeAtomic('ses_A', snapshot);
        expect((await make().read('ses_A'))!.obj.sessionData.meta.goalHistory).toEqual([proof]);
        expect(retainGoalHistory(snapshot,'ses_B',[proof])).toBe(snapshot);
        expect(parseGoalHistory([{ ...proof, sessionId:'ses_B' }], 'ses_A')).toEqual([]);
    } finally { if (!path.resolve(directory).startsWith(base+path.sep)) throw Error('Fixture escaped'); fs.rmSync(directory,{recursive:true,force:true}); }
});
