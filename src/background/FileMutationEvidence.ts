import { extractFilesFromToolPart } from '../changes/FileChangeExtractor';
import type { BackendTool } from '../transport/protocol/BackendContract';

/** Completed mutation tools, never paths mentioned by read/search/shell output. */
export function mutationPaths(tool:BackendTool):string[]{
    return extractFilesFromToolPart({tool:tool.name,state:tool.native.state}).map(f=>f.filePath);
}
/** Keep native identity and only path evidence while paging large child transcripts. */
export function compactMutation(tool:BackendTool):BackendTool|undefined {
    const paths=mutationPaths(tool);if(!paths.length)return;
    if(paths.length>10000)throw Error('Tool file evidence bound exceeded');
    return {...tool,native:{state:{status:tool.status,input:{filePath:paths[0]},metadata:{
        filediff:{file:paths[0]},files:paths.map(filePath=>({filePath})),
    }}}};
}
