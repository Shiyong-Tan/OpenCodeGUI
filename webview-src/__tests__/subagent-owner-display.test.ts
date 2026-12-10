import fs from 'fs';
import vm from 'vm';
import * as ts from 'typescript';
test('the production subagent status projection excludes another prompt before attaching to Thinking',()=>{
    const source=ts.createSourceFile('main.js',fs.readFileSync('media/main.js','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
    let clause:ts.CaseClause|undefined,initializer:ts.Expression|undefined;
    const findCase=(n:ts.Node)=>{if(ts.isCaseClause(n)&&n.expression.getText(source)==="'subagentStatus'")clause=n;else ts.forEachChild(n,findCase);};findCase(source);
    const findVariable=(n:ts.Node)=>{if(ts.isVariableDeclaration(n)&&n.name.getText(source)==='incomingAgents')initializer=n.initializer;else ts.forEachChild(n,findVariable);};findVariable(clause!);
    const agents=[{sessionId:'child_A',ownerUserMsgId:'msg_A'},{sessionId:'child_B',ownerUserMsgId:'msg_B'},{sessionId:'legacy'}];
    const result=vm.runInNewContext('('+initializer!.getText(source)+')',{agents,sess:{lastTurnUserId:'msg_B'}});
    expect(result.map((a:{sessionId:string})=>a.sessionId)).toEqual(['child_B','legacy']);
    let filter:ts.Expression|undefined,running:ts.Expression|undefined;
    const findCounts=(n:ts.Node)=>{if(ts.isVariableDeclaration(n)){if(n.name.getText(source)==='filteringAppendPredecessor')filter=n.initializer;if(n.name.getText(source)==='runningCount')running=n.initializer;}ts.forEachChild(n,findCounts);};findCounts(clause!);
    const visible=[{sessionId:'child_B',state:'running'}],original=[{sessionId:'child_A',state:'running'},...visible];
    const filtered=vm.runInNewContext('('+filter!.getText(source)+')',{visibleAgents:visible,incomingAgents:visible,agents:original});
    expect(vm.runInNewContext('('+running!.getText(source)+')',{filteringAppendPredecessor:filtered,visibleAgents:visible,message:{runningCount:2}})).toBe(1);
});
