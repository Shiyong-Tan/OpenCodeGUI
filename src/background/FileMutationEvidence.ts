import { extractFilesFromToolPart } from '../changes/FileChangeExtractor';
import type { BackendTool } from '../transport/protocol/BackendContract';

/** Completed mutation tools, never paths mentioned by read/search/shell output. */
export function mutationPaths(tool:BackendTool):string[]{
    return extractFilesFromToolPart({tool:tool.name,state:tool.native.state}).map(f=>f.filePath);
}
