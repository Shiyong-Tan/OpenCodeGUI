import { mkdtemp,mkdir,writeFile,rm,realpath } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { NativeReceiptCatalog } from '../NativeReceiptCatalog';
import { nativeSignatureCodec,parseNativeReceipt } from '../native-supervision-protocol';
const integration='a'.repeat(64),key='b'.repeat(64);
const receipt={schemaVersion:1 as const,integrationId:integration,parentSessionId:'ses_A',rootId:'msg_rootA',assistantId:'msg_assistantA',callId:'call_A',childSessionId:'ses_childA',taskId:'task_A',attemptId:'attempt_A',alertId:'alert_A',messageId:'msg_alertA'};
test('only signed original-root receipts grant routing authority; misses can recover and foreign owners fail closed',async()=>{
    const directory=await realpath(await mkdtemp(join(tmpdir(),'native-receipt-')));
    try{
        const catalog=new NativeReceiptCatalog(directory,integration,key),path=join(directory,'native-supervision');
        expect(await catalog.lookup('ses_A','msg_alertA')).toBeUndefined();await mkdir(path);
        const signed=nativeSignatureCodec(integration,key,'receipt',parseNativeReceipt).encode(receipt);
        await writeFile(join(path,'msg_alertA.json'),JSON.stringify(signed));
        expect(await catalog.lookup('ses_A','msg_alertA')).toEqual(receipt);expect(await catalog.lookup('ses_B','msg_alertA')).toBeUndefined();
        signed.payload.rootId='msg_B';await writeFile(join(path,'msg_alertA.json'),JSON.stringify(signed));
        await expect(new NativeReceiptCatalog(directory,integration,key).lookup('ses_A','msg_alertA')).rejects.toThrow('routing unavailable');
        await expect(new NativeReceiptCatalog(directory,'c'.repeat(64),key).lookup('ses_A','msg_alertA')).rejects.toThrow('routing unavailable');
    }finally{await rm(directory,{recursive:true,force:true});}
});
