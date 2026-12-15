jest.mock('vscode', () => ({ window: { createOutputChannel: () => ({ appendLine() {} }) }, workspace: {} }), { virtual: true });
jest.mock('../transport/ServiceActivity', () => ({ queryServiceActivity: jest.fn() }));
import { queryServiceActivity } from '../transport/ServiceActivity';
import { OpenCodeClient } from '../OpenCodeClient';
function harness() {
 const host = Object.create(OpenCodeClient.prototype) as any;
 host.bindBackend = jest.fn(async () => undefined);
 Object.assign(host,{ workspaceRoot:'workspace', currentSessionId:'A', turnFinalWaitersBySession:new Map(), manualCompactions:new Map(), getServerConn:jest.fn(async()=>({port:42000,lock:{password:'fixture'}})),checkServerHealth:jest.fn(async()=>'ok'),getSupervisorStatus:jest.fn(()=>'disabled'),readSupervisorState:jest.fn() });
 Object.defineProperty(host,'supervisorIntegration',{value:{read:host.readSupervisorState},configurable:true});
 return host;
}
beforeEach(()=>jest.clearAllMocks());
test('in-flight turns and compaction block switching before any service calls',async()=>{
 const host=harness();host.turnFinalWaitersBySession.set('B',[]);
 await expect(host.assertSupervisorSwitchIdle()).rejects.toThrow('locked');expect(host.getServerConn).not.toHaveBeenCalled();
 host.turnFinalWaitersBySession.clear();host.manualCompactions.set('B',{});
 await expect(host.assertSupervisorSwitchIdle()).rejects.toThrow('locked');
});
test('server activity and unknown activity block switching',async()=>{
 const host=harness();(queryServiceActivity as jest.Mock).mockResolvedValue('active');
 await expect(host.assertSupervisorSwitchIdle()).rejects.toThrow('locked');
 (queryServiceActivity as jest.Mock).mockRejectedValue(new Error('activity unknown'));
 await expect(host.assertSupervisorSwitchIdle()).rejects.toThrow('unknown');
});
test('tracked processes block switching even when model sessions are idle',async()=>{
 const host=harness();(queryServiceActivity as jest.Mock).mockResolvedValue('idle');host.getSupervisorStatus.mockReturnValue('connected');
 host.readSupervisorState.mockResolvedValue({status:'observed',view:{tasks:[],executions:[{phase:'running'}]}});
 await expect(host.assertSupervisorSwitchIdle()).rejects.toThrow('processes are active');
 host.readSupervisorState.mockResolvedValue({status:'observed',view:{tasks:[],executions:[]}});
 await expect(host.assertSupervisorSwitchIdle()).resolves.toBeUndefined();
});

test('final releases the local gate but still verifies remote work before unlocking', async () => {
 const host=harness();host.turnFinalWaitersBySession.set('A',[]);
 await expect(host.assertSupervisorSwitchIdle()).rejects.toThrow('locked');
 host.turnFinalWaitersBySession.delete('A');
 (queryServiceActivity as jest.Mock).mockResolvedValue('active');
 await expect(host.assertSupervisorSwitchIdle()).rejects.toThrow('locked');
 (queryServiceActivity as jest.Mock).mockResolvedValue('idle');
 await expect(host.assertSupervisorSwitchIdle()).resolves.toBeUndefined();
});


test('native idle sessions can restart despite unfinished ledger rows; legacy and live processes still block', async () => {
 const host=harness();Object.defineProperty(host,'nativeBackend',{value:{},writable:true});
 (queryServiceActivity as jest.Mock).mockResolvedValue('idle');host.getSupervisorStatus.mockReturnValue('connected');
 host.readSupervisorState.mockResolvedValue({status:'observed',view:{tasks:[{phase:'active'}],executions:[]}});
 await expect(host.assertSupervisorSwitchIdle()).resolves.toBeUndefined();
 expect(queryServiceActivity).toHaveBeenCalledTimes(2);
 host.nativeBackend=undefined;
 await expect(host.assertSupervisorSwitchIdle()).rejects.toThrow('processes are active');
 host.nativeBackend={};host.readSupervisorState.mockResolvedValue({status:'observed',view:{tasks:[],executions:[{phase:'running'}]}});
 await expect(host.assertSupervisorSwitchIdle()).rejects.toThrow('processes are active');
});

test('a pre-launch failure is idle but uncertain launches and renewed activity remain locked', async () => {
 const host=harness();Object.defineProperty(host,'nativeBackend',{value:{},writable:true});host.getSupervisorStatus.mockReturnValue('connected');
 (queryServiceActivity as jest.Mock).mockResolvedValue('idle');
 const execution={phase:'start_failed',rootPid:null,cancelOutcomeUnknown:false};
 host.readSupervisorState.mockResolvedValue({status:'observed',view:{tasks:[],executions:[execution]}});
 await expect(host.assertSupervisorSwitchIdle()).resolves.toBeUndefined();
 execution.cancelOutcomeUnknown=true;
 await expect(host.assertSupervisorSwitchIdle()).rejects.toThrow('processes are active');
 execution.cancelOutcomeUnknown=false;
 (queryServiceActivity as jest.Mock).mockResolvedValueOnce('idle').mockResolvedValueOnce('active');
 await expect(host.assertSupervisorSwitchIdle()).rejects.toThrow('locked');
});


test('display ownership blockers do not replace the raw process safety read', async () => {
 const host=harness();Object.defineProperty(host,'nativeBackend',{value:{}});
 host.getSupervisorStatus.mockReturnValue('connected');
 (queryServiceActivity as jest.Mock).mockResolvedValue('idle');
 const read=jest.fn(async()=>({status:'observed',view:{tasks:[],executions:[]}}));
 Object.defineProperty(host,'supervisorIntegration',{value:{read}});
 host.readSupervisorState.mockResolvedValue({status:'unavailable',reason:'read_failed'});
 await expect(host.assertSupervisorSwitchIdle()).resolves.toBeUndefined();
 expect(read).toHaveBeenCalledWith('A');expect(host.readSupervisorState).not.toHaveBeenCalled();
 read.mockResolvedValueOnce({status:'unavailable',reason:'busy'} as never);
 await expect(host.assertSupervisorSwitchIdle()).rejects.toThrow('(busy)');
});
