import { createHash } from 'crypto';
export type AssociationStage='assistant'|'report'|'task';
export interface AssociationCandidate {rootId:string;assistant?:string;report?:string;task:string}
export interface SemanticEncoder {encode(text:string,query:boolean):Promise<readonly (readonly number[])[]>;dispose?():void}
export interface SemanticDecision {rootId:string;stage:AssociationStage;score:number;gap:number}
export class StagedMessageMatcher {
    private readonly cache=new Map<string,Promise<readonly (readonly number[])[]>>();
    constructor(private readonly encoder:SemanticEncoder,private readonly floor=.86,private readonly margin=.04){}
    clear(){this.cache.clear();}
    dispose(){this.clear();this.encoder.dispose?.();}
    private vector(text:string,query:boolean){
        const key=createHash('sha256').update((query?'q:':'p:')+text).digest('hex');
        let pending=this.cache.get(key);
        if(!pending){pending=this.encoder.encode(text,query);this.cache.set(key,pending);void pending.catch(()=>{if(this.cache.get(key)===pending)this.cache.delete(key);});}
        while(this.cache.size>1024)this.cache.delete(this.cache.keys().next().value!);
        return pending;
    }
    async match(text:string,candidates:readonly AssociationCandidate[]):Promise<SemanticDecision|undefined>{
        if(candidates.length<2||candidates.length>32||text.replace(/[^\p{L}\p{N}]/gu,'').length<12)return;
        if(new Set(candidates.map(c=>c.rootId)).size!==candidates.length)throw Error('Duplicate association candidate');
        const query=await this.vector(text,true);if(!query.length)return;
        for(const stage of ['assistant','report','task'] as const){
            // Every stage compares all candidates. A missing source uses its stable
            // task description as a contrast, never an artificial zero score.
            if(stage!=='task'&&!candidates.some(c=>c[stage]?.trim()))continue;
            const ranked=await Promise.all(candidates.map(async candidate=>{
                const evidence=candidate[stage]?.trim()||candidate.task;
                const docs=await this.vector(evidence,false);if(!docs.length)throw Error('Empty semantic evidence');
                const score=query.reduce((sum,q)=>sum+Math.max(-1,...docs.map(d=>{
                    if(d.length!==q.length||!d.length)throw Error('Invalid semantic vector');
                    const value=q.reduce((total,n,i)=>total+n*d[i],0);if(!Number.isFinite(value))throw Error('Non-finite semantic score');return value;
                })),0)/query.length;
                return {rootId:candidate.rootId,score};
            }));
            ranked.sort((a,b)=>b.score-a.score);
            const best=ranked[0],gap=best.score-ranked[1].score;
            if(best.score>=this.floor&&gap>=this.margin)return {rootId:best.rootId,stage,score:best.score,gap};
        }
    }
}
