import { readPromptFileClaims, type PromptChangeProof } from '../background/NativePromptChanges';
import { message } from '../transport/protocol/V2Codec';
import type { V2Backend } from '../transport/protocol/V2Backend';
const report={version:1 as const,sessionId:'ses_parent',taskId:'msg_A',added:['a.py','reported-only.py'],modified:[],deleted:[]};
function fixture(owned:boolean){
 const user=message({id:'msg_A',type:'user',time:{created:100},text:'Work'},'ses_parent');
 const step=message({id:'msg_step',type:'assistant',time:{created:120,completed:130},content:[],snapshot:{files:['a.py']}},'ses_parent');
 const changedFiles=jest.fn(async()=>[] as string[]);
 const backend={controls:{changedFiles}} as unknown as V2Backend;
 const proof:PromptChangeProof={records:[user,step],owners:new Map([['msg_A','msg_A'],...(owned?[['msg_step','msg_A'] as [string,string]]:[])]),children:[],taskIds:new Set(['msg_A']),reports:[{report,messageId:'msg_step',at:140}]};
 return {backend,proof,changedFiles};
}
test('registered file reports display without requiring a matching global workspace diff',async()=>{
 const f=fixture(true),preview=jest.fn(async()=>{});
 const claims=await readPromptFileClaims(f.backend,'ses_parent',f.proof,p=>p,preview);
 expect(claims).toEqual([{rootId:'msg_A',files:['a.py','reported-only.py'],shared:[],unverified:['a.py','reported-only.py']}]);
 expect(preview).not.toHaveBeenCalled();
});
test('a model-declared list does not become file rollback proof',async()=>{
 const f=fixture(false);
 expect(await readPromptFileClaims(f.backend,'ses_parent',f.proof,p=>p)).toEqual([{rootId:'msg_A',files:['a.py','reported-only.py'],shared:[],unverified:['a.py','reported-only.py']}]);
 expect(f.proof.owners.has('msg_step')).toBe(false);
});
test.each(['old','future','unregistered'])('unrelated or out-of-window reports are ignored: %s',async kind=>{
 const f=fixture(false);
 if(kind==='old')f.proof={...f.proof,reports:[{report,messageId:'msg_step',at:90}]};
 if(kind==='future')f.proof={...f.proof,records:f.proof.records.map(r=>r.id==='msg_A'?{...r,createdAt:150}:r)};
 if(kind==='unregistered')f.proof={...f.proof,taskIds:new Set()};
 expect((await readPromptFileClaims(f.backend,'ses_parent',f.proof,p=>p)).flatMap(c=>c.files)).toEqual([]);
});
test('a reused or uncertain child may report paths for display while rollback remains fenced',async()=>{
 const parent=message({id:'msg_A',type:'user',time:{created:100},text:'Work'},'ses_parent');
 const header='<!-- oc-ui:reply-to=msg_A -->\n\n';
 const childReport={...report,added:['child.py']};
 const child=[message({id:'msg_child_input',type:'user',time:{created:110},text:'Work'},'ses_child'),
  message({id:'msg_child_result',type:'assistant',time:{created:120,completed:125},snapshot:{files:['child.py']},content:[{type:'text',text:header+'Done\n<!-- oc-ui:files='+JSON.stringify(childReport)+' -->'}]},'ses_child'),
  message({id:'msg_child_idle',type:'idle',time:{created:130},outcome:'succeeded'},'ses_child')];
 const backend={transport:{connection:{directory:'D:/project'}},controls:{changedFiles:async()=>[]},sessions:{getSession:async()=>({parentId:'ses_parent',location:{directory:'D:/project'}}),messages:async()=>({items:child})}} as unknown as V2Backend;
 const proof:PromptChangeProof={records:[parent],owners:new Map([['msg_A','msg_A']]),children:[{rootId:'msg_A',childId:'ses_child',ambiguous:true}],taskIds:new Set(['msg_A'])};
 expect(await readPromptFileClaims(backend,'ses_parent',proof,p=>p)).toEqual([{rootId:'msg_A',files:['child.py'],shared:[],unverified:['child.py'],evidencePending:true}]);
});

test('literature reports cannot acquire a typesetting file merely present in the shared workspace diff',async()=>{
 const f=fixture(false),files=['review.md','source_matrix.csv','search_log.md'];
 f.proof={...f.proof,reports:[{report:{...report,added:files},messageId:'msg_step',at:140}],records:[f.proof.records[0],
  message({id:'msg_step',type:'assistant',time:{created:120,completed:130},content:[],snapshot:{files:['build_latex.py',...files]}},'ses_parent')]};
 f.changedFiles.mockResolvedValue(['build_latex.py',...files]);
 const result=await readPromptFileClaims(f.backend,'ses_parent',f.proof,p=>p);
 expect(result).toEqual([{rootId:'msg_A',files:[...files].sort(),shared:[],unverified:[...files].sort()}]);
});
