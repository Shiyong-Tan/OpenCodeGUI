import { readForegroundHandoff } from '../background/ForegroundHandoff';
const scope={sessionId:'ses_A',rootId:'msg_A',anchorId:'msg_reply'};
const identity={sessionId:scope.sessionId,userMessageId:scope.rootId,assistantMessageId:scope.anchorId};
function reader(){return {supportsIndependentBackgroundTasks:true,readBackgroundRounds:jest.fn(async()=>[] as any[]),isNativePromptFinal:jest.fn(async()=>false)};}
test('a confirmed foreground-only final has no pending presentation',async()=>{
    const r=reader();r.isNativePromptFinal.mockResolvedValue(true);
    expect(await readForegroundHandoff(r,identity,jest.fn())).toBeUndefined();
});
test('pending children are known before the main reply seals',async()=>{
    const r=reader(),round={...scope,phase:'working'};r.readBackgroundRounds.mockResolvedValue([round]);
    expect(await readForegroundHandoff(r,identity,jest.fn())).toEqual({...scope,round});
    expect(r.readBackgroundRounds).toHaveBeenCalledWith([scope],new Map([[scope.anchorId,scope.rootId]]));
});
test('already returned follow-up stays pending until the monitor persists delivery',async()=>{
    const r=reader();r.readBackgroundRounds.mockResolvedValue([{...scope,phase:'complete',replyId:'msg_later'}]);
    expect(await readForegroundHandoff(r,identity,jest.fn())).toEqual(scope);
});
test('observation failure remains checking, and never declares completion',async()=>{
    const r=reader(),log=jest.fn();r.readBackgroundRounds.mockRejectedValue(Error('offline'));
    expect(await readForegroundHandoff(r,identity,log)).toEqual(scope);expect(log).toHaveBeenCalledTimes(1);
});
test('V1 does not read native background status',async()=>{
    const r=reader();r.supportsIndependentBackgroundTasks=false;
    expect(await readForegroundHandoff(r,identity,jest.fn())).toBeUndefined();expect(r.readBackgroundRounds).not.toHaveBeenCalled();
});

test('slow observation releases a checking receipt after one second',async()=>{
    jest.useFakeTimers();
    try{const r=reader();r.readBackgroundRounds.mockImplementation(()=>new Promise(()=>undefined));
        const pending=readForegroundHandoff(r,identity,jest.fn());await jest.advanceTimersByTimeAsync(1000);
        expect(await pending).toEqual(scope);
    }finally{jest.useRealTimers();}
});
