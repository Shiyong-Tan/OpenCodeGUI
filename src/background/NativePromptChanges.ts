import type { FileReport } from '../association/ReplyMetadata';
import type { BackendMessage } from '../transport/protocol/BackendContract';
import type { ChildFileInvocation } from './NativeChildFileRanges';

export interface PromptChangeProof {
    records: readonly BackendMessage[];
    taskIds?: ReadonlySet<string>;
    declaredOwners?: ReadonlyMap<string,string>;
    reports?: readonly {report:FileReport;messageId:string;at:number}[];
    owners: ReadonlyMap<string,string>;
    children: readonly ChildFileInvocation[];
}
export interface NativePromptFileList { files:string[];shared:string[];unverified?:string[];settlementPending?:boolean;evidencePending?:boolean;commitHead?:string;commitBase?:string }
