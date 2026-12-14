import vm from 'vm';
const {extractCurrentMainFunction}=require('../../scripts/chat-window-adaptive-range-harness');
class Bubble {
 dataset:{messageId:string}; indicator:any=null;classes=new Set<string>();
 constructor(id:string){this.dataset={messageId:id};}
 classList={toggle:(name:string,yes:boolean)=>yes?this.classes.add(name):this.classes.delete(name)};
 querySelector(){return this.indicator;}
 appendChild(node:any){this.indicator=node;node.remove=()=>{this.indicator=null;};}
}
function fixture(){
 const rounds=[{rootId:'msg_A',anchorId:'reply_A',childIds:['child_A'],phase:'working'},{rootId:'msg_B',anchorId:'reply_B',childIds:['child_B'],phase:'working'}];
 const session:any={backgroundRounds:rounds,timeline:['msg_A','reply_A','msg_B','reply_B'],hiddenSet:new Set(),thinkingId:'reply_B',finalAssistantLock:{assistantMsgId:'reply_B'}};
 const other:any={backgroundRounds:[{rootId:'msg_C',anchorId:'reply_C',childIds:['child_C'],phase:'working'}],timeline:['msg_C','reply_C']};
 const bubbles=[new Bubble('reply_A'),new Bubble('reply_B')];
 let active=session;
 const context=vm.createContext({Date,Map,Set,setTimeout,getSessionState:(id:string)=>id==='ses_A'?session:other,activeSessionId:'ses_A',
 document:{getElementById:()=>({querySelectorAll:()=>bubbles}),createElement:()=>({setAttribute(){}})},
 handleBackgroundIndicatorPatchResult:jest.fn(),sessionHasActiveBackgroundSubagents:()=>true,sessionHasVisibleThinkingAssistant:()=>true});
 context.getSessionState=(id:string)=>id===context.activeSessionId?active:(id==='ses_A'?session:other);
 for(const name of ['resolveOwnedActivityAnchor','ownedActivityVisible','shouldShowBackgroundSubagentIndicator','applyBackgroundSubagentIndicator','armBackgroundSubagentIndicator'])vm.runInContext(extractCurrentMainFunction('function '+name+'('),context);
 return {context,session,other,rounds,bubbles,switchToOther:()=>{context.activeSessionId='ses_C';active=other;},pulse:(id:string,anchor:string|null=null)=>context.armBackgroundSubagentIndicator('ses_A',anchor,'backgroundActivityPulse',id,true)};
}
afterEach(()=>jest.useRealTimers());
test('interleaved background tasks pulse on their own bubbles while a newer foreground task is thinking',()=>{
 jest.useFakeTimers();const f=fixture();f.pulse('child_A');const first=f.bubbles[0].indicator;
 expect(first).toBeTruthy();expect(f.bubbles[1].indicator).toBeNull();
 jest.advanceTimersByTime(1500);f.pulse('child_B');expect(f.bubbles.every(b=>!!b.indicator)).toBe(true);
 f.pulse('child_A');expect(f.bubbles[0].indicator).toBe(first);
 expect(f.context.shouldShowBackgroundSubagentIndicator(f.session,{id:'reply_A',role:'assistant',meta:{isThinking:true}})).toBe(true);
 jest.advanceTimersByTime(1500);expect(f.bubbles[0].indicator).toBeNull();expect(f.bubbles[1].indicator).toBeTruthy();
 jest.advanceTimersByTime(1500);expect(f.bubbles[1].indicator).toBeNull();
});
test('unknown, conflicting, hidden and completed ownership never falls back to the latest assistant',()=>{
 jest.useFakeTimers();const f=fixture();f.pulse('unknown','reply_B');expect(f.bubbles.every(b=>!b.indicator)).toBe(true);
 f.rounds[1].childIds=['child_A'];f.pulse('child_A');expect(f.bubbles.every(b=>!b.indicator)).toBe(true);
 f.rounds[1].childIds=['child_B'];f.session.hiddenSet.add('msg_A');f.pulse('child_A');expect(f.bubbles[0].indicator).toBeNull();
 f.session.hiddenSet.clear();f.pulse('child_A');f.rounds[0].phase='complete';f.context.applyBackgroundSubagentIndicator(f.session);expect(f.bubbles[0].indicator).toBeNull();
});
test('inactive-session pulses update only their session and restored mounting uses the same visual owner',()=>{
 jest.useFakeTimers();const f=fixture();f.switchToOther();f.pulse('child_A');expect(f.bubbles.every(b=>!b.indicator)).toBe(true);
 expect(f.session.backgroundActivityByAssistant.has('reply_A')).toBe(true);expect(f.other.backgroundActivityByAssistant).toBeUndefined();
 f.context.activeSessionId='ses_A';f.context.getSessionState=(id:string)=>id==='ses_A'?f.session:f.other;
 f.context.applyBackgroundSubagentIndicator(f.session);expect(f.bubbles[0].indicator).toBeTruthy();
});
