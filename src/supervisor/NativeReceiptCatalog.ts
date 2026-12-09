import { open, realpath } from 'fs/promises';
import { join } from 'path';
import { nativeSignatureCodec, parseNativeReceipt, type NativeReceipt } from './native-supervision-protocol';

/** Read-only authenticated routing proof, independent of live panel connectivity. */
export class NativeReceiptCatalog {
    private readonly cache=new Map<string,Readonly<NativeReceipt>>();
    private readonly codec;
    private readonly directory:string;
    constructor(privateDirectory:string,private readonly integrationId:string,key:string){
        this.directory=join(privateDirectory,'native-supervision');
        this.codec=nativeSignatureCodec(integrationId,key,'receipt',parseNativeReceipt);
    }
    async lookup(session:string,id:string):Promise<Readonly<NativeReceipt>|undefined>{
        if(!/^ses_[A-Za-z0-9_-]{1,160}$/.test(session)||!/^msg_[A-Za-z0-9_-]{1,176}$/.test(id))return;
        const cached=this.cache.get(id);if(cached)return cached.parentSessionId===session?cached:undefined;
        const path=join(this.directory,id+'.json');
        try{
            if(await realpath(this.directory)!==this.directory||await realpath(path)!==path)throw Error('Redirected native receipt');
            const file=await open(path,'r');let payload:unknown;
            try{const stat=await file.stat();if(!stat.isFile()||stat.size>4096)throw Error('Native receipt bound');
                const buffer=Buffer.alloc(4097);let size=0;
                while(size<buffer.length){const read=await file.read(buffer,size,buffer.length-size,null);if(!read.bytesRead)break;size+=read.bytesRead;}
                if(size>4096)throw Error('Native receipt bound');payload=JSON.parse(buffer.subarray(0,size).toString('utf8'));
            }finally{await file.close();}
            const receipt=this.codec.decode(payload);
            if(receipt.integrationId!==this.integrationId||receipt.messageId!==id)throw Error('Native receipt scope mismatch');
            if(this.cache.size>=1024)throw Error('Native receipt capacity');
            const result=Object.freeze(receipt);this.cache.set(id,result);return result.parentSessionId===session?result:undefined;
        }catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return;throw Error('Authenticated native alert routing unavailable');}
    }
}
