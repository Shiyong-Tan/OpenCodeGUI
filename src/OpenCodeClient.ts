import { goalProcessMetrics } from './goal/GoalProcessMetrics';
import { supervisorSwitchBlocked } from './supervisor/SwitchActivity';
import { collectReportedTaskFiles } from './changes/ReportedTaskFiles';
import { filterWorkspaceGitFiles } from './changes/GitIgnoreFilter';
import { WorkspaceMutationGate } from './runtime/WorkspaceMutationGate';
import { BackendOperationError } from './transport/protocol/BackendContract';
import { BackgroundEventRouter } from './background/BackgroundEventRouter';
import { BackgroundRoundReader } from './background/BackgroundRoundReader';
import type { NativePromptFileList } from './background/NativePromptChanges';
import { internalTaskPrompt, ReplyMetadataStream, publicProtocolValue } from './association/ReplyMetadata';
import { PromptWatchdog, reviewTask } from './background/PromptWatchdog';
import { backgroundProgressKey } from './background/BackgroundProgress';
import { PromptReview, type ReviewScope } from './background/PromptReview';
import type { BackgroundRound, BackgroundScope } from './background/BackgroundProtocol';
import { readGoalRuntime, readSessionRuntime } from './goal/GoalRuntime';
import { GoalReplyReader, type GoalReplyScope } from './goal/GoalReply';
import { GoalHistoryReader } from './goal/GoalHistory';
import { GoalRootReader } from './goal/GoalRootReader';
import { V2GoalAdapter } from './goal/V2GoalAdapter';
import type { GoalAction, GoalSnapshot, GoalRuntime } from './goal/GoalProtocol';
import { discoverNativeRequests } from './permissions/NativeRequestDiscovery';
import { reviewChildCards } from './events/ChildCardReview';
import { LinuxServiceOwner } from './transport/LinuxServiceOwner';
import { ProtocolConnectionOwner, type ProtocolBinding } from './transport/protocol/ProtocolConnectionOwner';
import { decodeV2Event, type BackendEvent } from './transport/protocol/V2EventAdapter';
import { V2EventIntegration, nativeToolFragment } from './transport/protocol/V2EventIntegration';
import type { V2Backend } from './transport/protocol/V2Backend';
import { InboxSteering, type SteeringInput } from './transport/protocol/InboxSteering';
import { NativeCompaction } from './transport/protocol/NativeCompaction';
import { probeServerHealth } from './transport/protocol/ProtocolNegotiator';
import { repairFailedManualCompaction } from './continuation/ManualCompaction';
import { SupervisorActivationPending } from './supervisor/ActivationPending';
import { activateSupervisorService } from './supervisor/activate-service';
import { fillSupervisorTitles } from './supervisor/SupervisorTitles';
import { configureSupervisor } from './supervisor/SupervisorSetup';
import { PermissionReviewService, type PermissionSnapshot } from './permissions/PermissionReviewService';
import { SupervisorAssistantObserver, type SupervisorAssistantActivity } from './supervisor/SupervisorAssistantObserver';
import type { SupervisorRound, ParentExecution } from './supervisor/SupervisorRoundStore';
import type { NotificationIdentity } from './supervisor/notification-identity-protocol';
import { SupervisorNotificationIngress } from './supervisor/SupervisorNotificationIngress';
import { SupervisorExperiment } from './supervisor/SupervisorExperiment';
import { NormalSupervisorIntegration } from './supervisor/NormalSupervisorIntegration';
import type { NormalSupervisorLaunchStore } from './supervisor/NormalSupervisorLaunchStore';
import * as https from 'https';
import * as path from 'path';
import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { GitUndoEngine } from './undo/GitUndoEngine';
import { normalizeTouchedFiles } from './undo/GitPathUtils';
import { runGit } from './undo/GitRunner';
import { GitCapabilities, FileChangeSpec } from './undo/types';
import {
    getCopilotSpeedMultiplierKeys,
    getLocalCopilotSpeedMultiplierMap,
    inferCopilotSpeedMultiplier,
    isCopilotProviderId,
    normalizeCopilotModelKey,
    parseCopilotMultiplierHtml
} from './copilotSpeedMapping';
import { ModelQuotaService } from './models/ModelQuotaService';
import { CompactionProviderError, findCompactionOnlyStop, verifyCompactionResult } from './continuation/CompactionOutcome';
import type { ModelInfo, ModelQuota } from './models/types';
import { OpenCodeCommandResolver } from './transport/OpenCodeCommandResolver';
import { OpenCodeProcessRunner } from './transport/OpenCodeProcessRunner';
import { OpenCodeHttpClient, type ServerConnection, type ServerFetchOptions } from './transport/OpenCodeHttpClient';
import { OpenCodeServerLockStore } from './transport/OpenCodeServerLockStore';
import { OpenCodeEventStream } from './transport/OpenCodeEventStream';
import { OpenCodeServerProcess } from './transport/OpenCodeServerProcess';
import { OpenCodeServerController } from './transport/OpenCodeServerController';
import { WindowsServiceJob } from './transport/WindowsServiceJob';
import type { OpenCodeServiceRecordStore } from './transport/OpenCodeServiceRecordStore';
import { queryServiceActivity } from './transport/ServiceActivity';
import { mapServerEventToChatEvents } from './events/OpenCodeEventMapper';
import { AssistantSseDiagnostics } from './diagnostics/AssistantSseDiagnostics';
import {
    buildChangeSpecs,
    extractDeletedPathsFromCommand,
    extractFilesFromEvent,
    extractFilesFromToolPart,
    extractPatchText,
    extractWrittenPathsFromBashCommand,
    mergeChangeSpecs,
    normalizeIncomingFileSnapshots,
    type FileSnapshot,
} from './changes/FileChangeExtractor';
import { PendingTurnChangeStore, type PendingTurnChanges } from './changes/PendingTurnChangeStore';
export type { ModelInfo, ModelQuota, ModelQuotaRow } from './models/types';
export type { FileSnapshot } from './changes/FileChangeExtractor';

export type AgentInfo = {
    id: string;
    mode: string;
    hidden: boolean;
    description?: string;
};

type CopilotSpeedMultiplierCache = {
    fetchedAt: number;
    multipliers: Record<string, string>;
};

export type SessionInfo = {
    id: string;
    title: string;
    updated: string;
    cwd?: string;
    parentID?: string;
};

export type QuestionOverlayOption = {
    id: string;
    label: string;
};

export type QuestionOverlayPayload = {
    callId: string;
    requestId?: string;
    title: string;
    prompt: string;
    options: QuestionOverlayOption[];
    questions?: Array<{
        title: string;
        prompt: string;
        options: QuestionOverlayOption[];
        multiple?: boolean;
    }>;
};

export type PermissionReply = 'once' | 'always' | 'reject';

/**
 * Continuation-turn contract (Task 1 source-of-truth).
 *
 * State machine (must be treated as explicit lifecycle states):
 * sealed -> revive_armed -> bootstrap_buffering -> continuation_active -> continuation_finalized
 *        \-> invalidated
 * bootstrap_buffering/continuation_active -> orphaned (10s silence)
 * any revive-related state -> exhausted (more than 2 continuations)
 */
type ContinuationLifecycleState =
    | 'sealed'
    | 'revive_armed'
    | 'bootstrap_buffering'
    | 'continuation_active'
    | 'continuation_finalized'
    | 'orphaned'
    | 'invalidated'
    | 'exhausted';

type ContinuationSuppressionReason =
    | 'submitted-prompt'
    | 'max-continuations-exhausted'
    | 'ttl-expired'
    | 'invalid-state';

/**
 * Metadata contract for continuation assistant messages.
 * - continuationChainId: stable identity shared by sealed final + all continuations
 * - priorAssistantFinalMsgId: immutable assistant final this continuation follows
 * - continuationSequence: 1..N within the same chain (max N=2 in v1)
 */
export type ContinuationMessageMetadata = {
    continuationChainId: string;
    priorAssistantFinalMsgId: string;
    continuationSequence: number;
};

type ContinuationChainRuntime = {
    continuationChainId: string;
    priorAssistantFinalMsgId: string;
    sealedAt: number;
    state: ContinuationLifecycleState;
    continuationCount: number;
    latestContinuationMeta?: ContinuationMessageMetadata;
    invalidatedReason?: ContinuationSuppressionReason;
    invalidatedAt?: number;
};

type ContinuationSlotDisposition = 're-init in continuation' | 'stay cleared' | 'different key';

type ContinuationStateSlotManifestEntry = {
    slot: string;
    clearedBy: 'finishTurn' | 'clearFinalizeSessionState' | 'clearSilenceTimer';
    disposition: ContinuationSlotDisposition;
    note: string;
};

export const CONTINUATION_TURN_INVARIANTS = Object.freeze({
    reviveTtlMs: 30_000,
    maxContinuationsPerOriginalTurn: 2,
    suppressionRule: 'suppress only after submitted prompt (typing does not suppress)' as const,
    exhaustedPolicy: 'log-and-drop' as const,
    reviveBootstrapBufferWindowMs: 2_000,
    orphanCleanupTimeoutMs: 10_000,
});

/**
 * State-slot manifest for everything cleared by finishTurn() and clearFinalizeSessionState().
 * Implementers MUST use this as the continuation bootstrap checklist.
 */
export const CONTINUATION_STATE_SLOT_MANIFEST: ReadonlyArray<ContinuationStateSlotManifestEntry> = [
    { slot: 'turnStateBySession', clearedBy: 'finishTurn', disposition: 're-init in continuation', note: 'new TurnState for continuation turn' },
    { slot: 'pendingTurnChangesBySession', clearedBy: 'finishTurn', disposition: 're-init in continuation', note: 'new pending queue for continuation turn' },
    { slot: 'turnWriteStateBySession', clearedBy: 'finishTurn', disposition: 'different key', note: 'bind to continuation hidden user anchor turnKey' },
    { slot: 'activeTurnOpIdBySession', clearedBy: 'finishTurn', disposition: 'stay cleared', note: 'continuation gets a fresh op association' },
    { slot: 'canceledActiveTurnBySession', clearedBy: 'finishTurn', disposition: 're-init in continuation', note: 'must restart as not canceled' },
    { slot: 'pendingUserMsgIdBySession', clearedBy: 'finishTurn', disposition: 'different key', note: 'continuation hidden user anchor owns parent link' },
    { slot: 'pendingAssistantMsgIdBySession', clearedBy: 'finishTurn', disposition: 'different key', note: 'fresh continuation assistant id only' },
    { slot: 'currentTurnUserMsgIdBySession', clearedBy: 'finishTurn', disposition: 'different key', note: 'new hidden continuation user anchor' },
    { slot: 'displayTurnUserMsgIdBySession', clearedBy: 'finishTurn', disposition: 'stay cleared', note: 'hidden continuation anchor must stay non-visible' },
    { slot: 'hiddenControlUserMsgIdsBySession', clearedBy: 'finishTurn', disposition: 're-init in continuation', note: 'new hidden-control scope for continuation' },
    { slot: 'hiddenControlAssistantMsgIdsBySession', clearedBy: 'finishTurn', disposition: 're-init in continuation', note: 'new hidden assistant suppression scope' },
    { slot: 'pendingStopContinuationUserBySession', clearedBy: 'finishTurn', disposition: 'stay cleared', note: 'auto stop is not revived in continuation v1' },
    { slot: 'currentTurnAssistantMsgIdBySession', clearedBy: 'finishTurn', disposition: 'different key', note: 'fresh continuation assistant message id' },
    { slot: 'currentTurnStartedAtBySession', clearedBy: 'finishTurn', disposition: 're-init in continuation', note: 'new continuation turn start timestamp' },
    { slot: 'turnProcessingPausedAtBySession', clearedBy: 'finishTurn', disposition: 're-init in continuation', note: 'new continuation interactive-wait interval' },
    { slot: 'turnProcessingPausedMsBySession', clearedBy: 'finishTurn', disposition: 're-init in continuation', note: 'new continuation accumulated wait duration' },
    { slot: 'lastSseAtBySession', clearedBy: 'finishTurn', disposition: 're-init in continuation', note: 'resume SSE liveness for continuation turn' },
    { slot: 'silenceTimerBySession', clearedBy: 'clearSilenceTimer', disposition: 're-init in continuation', note: 'new silence timer schedule per continuation turn' },
    { slot: 'turnFinalAtBySession', clearedBy: 'clearFinalizeSessionState', disposition: 're-init in continuation', note: 'new final candidate timestamp for continuation terminal phase' },
    { slot: 'turnFinalMsgIdBySession', clearedBy: 'clearFinalizeSessionState', disposition: 'different key', note: 'must point to continuation assistant id, never sealed final id' },
    { slot: 'finalizingMsgIdBySession', clearedBy: 'clearFinalizeSessionState', disposition: 'different key', note: 'must lock continuation assistant id only' },
    { slot: 'turnFinalResolvedBySession', clearedBy: 'clearFinalizeSessionState', disposition: 're-init in continuation', note: 'continuation final resolver must start unresolved' },
    { slot: 'turnFinalSourceBySession', clearedBy: 'clearFinalizeSessionState', disposition: 're-init in continuation', note: 'rebound to continuation final source' },
    { slot: 'turnSettleAttemptsBySession', clearedBy: 'clearFinalizeSessionState', disposition: 're-init in continuation', note: 'fresh settle loop counters' },
    { slot: 'turnSettleLastLenBySession', clearedBy: 'clearFinalizeSessionState', disposition: 're-init in continuation', note: 'fresh settle baseline' },
    { slot: 'turnSettleStableCountBySession', clearedBy: 'clearFinalizeSessionState', disposition: 're-init in continuation', note: 'fresh settle stability counter' },
    { slot: 'turnSettleLastFingerprintBySession', clearedBy: 'clearFinalizeSessionState', disposition: 're-init in continuation', note: 'fresh settle fingerprint tracking' },
    { slot: 'turnSettleNoDeltaCountBySession', clearedBy: 'clearFinalizeSessionState', disposition: 're-init in continuation', note: 'fresh no-delta settle counter' },
    { slot: 'lockedFinalSettleAttemptsBySession', clearedBy: 'clearFinalizeSessionState', disposition: 're-init in continuation', note: 'locked settle attempts restart per continuation' },
    { slot: 'turnRescueTimerBySession', clearedBy: 'clearFinalizeSessionState', disposition: 're-init in continuation', note: 'fresh rescue watchdog lifecycle' },
    { slot: 'turnRescueRunIdBySession', clearedBy: 'clearFinalizeSessionState', disposition: 're-init in continuation', note: 'fresh rescue run ids' },
    { slot: 'turnSseDrainTimerBySession', clearedBy: 'clearFinalizeSessionState', disposition: 're-init in continuation', note: 'fresh SSE drain timer for continuation settle' },
    { slot: 'turnRecoveryModeBySession', clearedBy: 'clearFinalizeSessionState', disposition: 're-init in continuation', note: 'continuation starts in explicit recovery mode' },
    { slot: 'turnResyncEpochBySession', clearedBy: 'clearFinalizeSessionState', disposition: 're-init in continuation', note: 'resync epoch restarts for continuation flow' },
    { slot: 'finishedTurnAtBySession', clearedBy: 'finishTurn', disposition: 'different key', note: 'sealed timestamp remains chain metadata; continuation timing is separate' },
    { slot: 'turnFinishedBySession', clearedBy: 'finishTurn', disposition: 'different key', note: 'sealed-turn marker remains conceptually sealed; continuation has independent active state' },
];

export type PermissionOverlayPayload = {
    sessionId: string;
    permissionId: string;
    requestId?: string;
    permission: string;
    patterns: string[];
    metadata?: any;
    toolCallId?: string;
};

export type SessionMessageDetail = {
    info?: any;
    parts?: any[];
};

export type AuthoritativeDiffFileSetResult = {
    files: string[];
    queriedIds: string[];
    missingIds: string[];
    source: 'message-summary-diffs' | 'native-turn-diff';
};

export type CommitPendingTurnChangesResult = {
    status: 'committed' | 'noop' | 'skipped' | 'failed';
    msgToBaseCommit?: string;
    msgToCommit?: string;
    reason?: string;
    touchedFiles?: string[];
};

export type CommitPendingTurnChangesOptions = {
    authoritativeFiles?: string[];
};

export type ChatEvent = {
    type: 'text' | 'session' | 'raw' | 'permission' | 'diff' | 'message' | 'appendUserMessage' | 'error' | 'tool' | 'toolPatch' | 'files' | 'assistantMessageMeta' | 'assistantPhase' | 'subagentTerminated' | 'questionOverlay' | 'questionChanged' | 'permissionRequest' | 'permissionReplied' | 'autoResumeStallWarn' | 'autoResumeStallClear' | 'autoResumeHardStop' | 'todoUpdate' | 'sessionUsage' | 'turnInFlight' | 'turnResolved' | 'backgroundActivityPulse' | 'serviceUnavailable' | 'serviceRecovered' | 'goalReplyChanged';
    text?: string;
    sessionId?: string;
    parentSessionId?: string;
    agentSessionId?: string;
    displayTarget?: 'parent' | 'agent-lane';
    promptScoped?: boolean;
    files?: FileSnapshot[];
    messageId?: string;
    messageIndex?: number;
    timeCreated?: number;
    completedAt?: number;
    lastText?: string;
    /** Captured at emission, before asynchronous listener queues can admit another prompt. */
    foregroundUserMsgId?: string;
    assistantMsgId?: string;
    rootUserMsgId?: string;
    appendUserMsgId?: string;
    clientMessageId?: string;
    parentId?: string;
    tmpKey?: string;
    callId?: string;
    requestId?: string;
    title?: string;
    prompt?: string;
    options?: QuestionOverlayOption[];
    questions?: Array<{
        title: string;
        prompt: string;
        options: QuestionOverlayOption[];
        multiple?: boolean;
    }>;
    permissionId?: string;
    permission?: string;
    patterns?: string[];
    response?: PermissionReply;
    metadata?: any;
    actionLabel?: string;
    secondaryActionLabel?: string;
    isSyntheticUser?: boolean;
    inFlight?: boolean;
    ownerMsgId?: string;
    finalizeReason?: string;
    isStatusUpdate?: boolean;
    todos?: Array<{content: string; status: string; priority: string}>;
    tool?: string;
    toolState?: { status?: string; input?: any; output?: any; progressText?: string; progressObservedAt?: number };
    mode?: string;
    agent?: string;
    modelID?: string;
    providerID?: string;
    isDone?: boolean;
    usage?: { used: number; size: number; amount: number };
    subagentOutcome?: 'done' | 'cancelled' | 'failed';
    nativeExecutionStartedAt?: number;
    phase?: 'assistant_progress' | 'assistant_final_candidate' | 'assistant_final_accepted';
    lane?: EventLane;
    source?: EventSource;
    continuationMeta?: ContinuationMessageMetadata;
    appendFollowup?: AppendFollowupIdentity;
};
type PendingQuestionControl = {
    callId: string;
    requestId?: string;
    title: string;
    prompt: string;
    options: QuestionOverlayOption[];
    questions: Array<{
        title: string;
        prompt: string;
        options: QuestionOverlayOption[];
        multiple?: boolean;
    }>;
};

type QuestionListItem = {
    id: string;
    sessionID: string;
    questions: Array<{
        header: string;
        question: string;
        options: Array<{ label: string; description?: string }>;
        multiple?: boolean;
    }>;
    tool?: {
        messageID: string;
        callID: string;
    };
};

export type ChatFilePart = string | {
    path?: string;
    url: string;
    mime: string;
};

export type ConflictDetail = {
    path: string;
    expectedExists: boolean;
    currentExists: boolean;
    diffText: string;
};

type Task1Metrics = {
    finalAcceptCount: number;
    finalAcceptLatencyTotalMs: number;
    falseDoneEvents: number;
    parentMismatchChecks: number;
    parentMismatchCount: number;
    resyncRecoveryAttempts: number;
    resyncRecoverySuccess: number;
};

type EventLane = 'main' | 'subagent' | 'unknown';

type NormalizedEvent = {
    type: string;
    sessionId?: string;
    messageId?: string;
    role?: string;
    parentId?: string;
    finish?: string;
    completedAt?: number;
    partType?: string;
    toolState?: string;
    source: EventSource;
    ts: number;
    lane: EventLane;
};


type TurnState = {
    compactionCheckPending?: boolean;
    terminalError?: string;
    pendingUserLocalKey?: string;
    pendingAssistantTmpKey?: string;
    noCommitTerminalTmpKey?: string;
    assistantMsgId?: string;
    exportInFlight: boolean;
    exportResolved: boolean;
    resolvedUserMsgId?: string;
    lastResolvedAssistantMsgId?: string;
    turnMessageIds?: Set<string>;
    assistantMessageIds?: Set<string>;
    continuationMeta?: ContinuationMessageMetadata;
    continuationState?: ContinuationLifecycleState;
    appendFollowupHandoff?: AppendFollowupHandoff;
};

type AppendFollowupHandoff = {
    phase: 'tool-calls-complete' | 'followup-active';
    predecessorAssistantMsgId: string;
    appendUserMsgId?: string;
    followupAssistantMsgId?: string;
    generation?: number;
    followupFinishedWithToolCalls?: boolean;
};

type PostFinalWatchState = {
    ownerMsgId: string;
    turnKey: string;
    changes: FileChangeSpec[];
    lastAssistantMsgId?: string;
};

type RevertedSegment = {
    isActive: boolean;
    discarded: boolean;
    startMessageId: string;
    startMessageIndex: number;
    endMessageId: string;
    endMessageIndex: number;
    opIds: string[];
    collapsed: boolean;
    conflicts: ConflictDetail[];
    messageIds?: string[];
    operationId?: string;
    startCommit?: string;
    startCommits?: string[];
    restoreCommit?: string;
    undoTargetCommit?: string;
    fileSet?: string[];
};

type EventSource = 'sse' | 'resync' | 'session-idle';
type ServerStatus = 'connected' | 'reconnecting' | 'error';

type PendingMainFinalGate = {
    messageId: string;
    messageIndex: number;
    parentId?: string;
    completedAt?: number;
    finish?: string;
    source: EventSource;
    createdAt: number;
};

type AppendPendingPrompt = {
    clientMessageId: string;
    text: string;
    serverMsgId?: string;
};

type AppendTurnState = {
    rootUserMsgId: string;
    pending: AppendPendingPrompt[];
    appendUserMsgIds: Set<string>;
    emittedAppendUserMsgIds: Set<string>;
    nextSuccessorGeneration?: number;
    activeSuccessor?: AppendFollowupIdentity;
};

export type AppendFollowupIdentity = {
    kind: 'append-followup';
    mode: 'same-turn-handoff' | 'post-final';
    sessionId: string;
    appendUserMsgId: string;
    predecessorAssistantMsgId: string;
    assistantMsgId: string;
    generation: number;
};

export type BeginAppendPromptResult = {
    sessionId: string;
    rootUserMsgId: string;
    clientMessageId: string;
};

const COPILOT_MODEL_MULTIPLIERS_DOC_URL = 'https://docs.github.com/en/copilot/reference/ai-models/supported-models';
const COPILOT_SPEED_MULTIPLIER_CACHE_KEY = 'opencode.copilotSpeedMultiplierCache.v1';
const COPILOT_SPEED_MULTIPLIER_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export class OpenCodeClient {
    private readonly assistantSseDiagnostics = new AssistantSseDiagnostics();
    private readonly modelQuotaService: ModelQuotaService;
    private readonly commandResolver: OpenCodeCommandResolver;
    private readonly processRunner: OpenCodeProcessRunner;
    private readonly httpClient: OpenCodeHttpClient;
    private readonly serverLocks: OpenCodeServerLockStore;
    private readonly eventStream: OpenCodeEventStream;
    private readonly serverProcessManager: OpenCodeServerProcess;
    private readonly serverController: OpenCodeServerController;
    public static outputChannel = vscode.window.createOutputChannel("OpenCode CLI");
    private workspaceRoot: string;
    private storage?: vscode.Memento;
    private readonly eventListeners = new Set<(event: ChatEvent) => void>();
    private currentSessionId?: string;
    private messageIndexById = new Map<string, number>();
    private messageOrder: string[] = [];
    private messageIndexByIdBySession = new Map<string, Map<string, number>>();
    private messageOrderBySession = new Map<string, string[]>();
    private messageIdAliasBySession = new Map<string, Map<string, string>>();
    private nextMessageIndex = 0;
    private internalMessageSeq = 0;
    private seqCounter = 0;
    private readonly revertedSegmentBySession = new Map<string, RevertedSegment>();
    private uiDebugChannel?: vscode.OutputChannel;
    private turnStateBySession = new Map<string, TurnState>();
    private pendingTurnChangesBySession = new PendingTurnChangeStore();
    private turnWriteStateBySession = new Map<string, { turnKey: string; hasWrites: boolean }>();
    private gitUndo?: GitUndoEngine;
    private gitUndoAvailable = false;
    private sessionUndoEnabled = new Map<string, boolean>();
    private assistantTextLengths = new Map<string, number>();
    private assistantTextLengthsByPart = new Map<string, number>();
    private nativeTextDeltaLengthsByPart = new Map<string, number>();
    private assistantTextById = new Map<string, string>();
    private assistantHasDelta = new Set<string>();
    private assistantStatusCleared = new Set<string>();
    private messageRoleById = new Map<string, string>();
    private lastCwdBySession = new Map<string, string>();
    private canceledActiveTurnBySession = new Map<string, boolean>();
    private activeTurnOpIdBySession = new Map<string, string>();
    private pendingUserMsgIdBySession = new Map<string, string>();
    private pendingAssistantMsgIdBySession = new Map<string, string>();
    private currentTurnUserMsgIdBySession = new Map<string, string>();
    private displayTurnUserMsgIdBySession = new Map<string, string>();
    private hiddenControlUserMsgIdsBySession = new Map<string, Set<string>>();
    private hiddenControlAssistantMsgIdsBySession = new Map<string, Set<string>>();
    private pendingStopContinuationUserBySession = new Map<string, number>();
    private currentTurnAssistantMsgIdBySession = new Map<string, string>();
    private currentTurnStartedAtBySession = new Map<string, number>();
    private turnProcessingPausedAtBySession = new Map<string, number>();
    private turnProcessingPausedMsBySession = new Map<string, number>();
    private lastSseAtBySession = new Map<string, number>();
    private lastObservedMsgIdBySession = new Map<string, string>();
    private lastProgressAtBySession = new Map<string, number>();
    private lastProgressKeyBySession = new Map<string, string>();
    private noProgressEpochsBySession = new Map<string, number>();
    private noProgressSinceBySession = new Map<string, number>();
    private autoResumeCountBySession = new Map<string, number>();
    private stallWarnedBySession = new Set<string>();
    private awaitingAutoResumeUserAnchorBySession = new Set<string>();
    private silenceTimerBySession = new Map<string, NodeJS.Timeout>();
    private turnFinalAtBySession = new Map<string, number>();
    private turnFinalMsgIdBySession = new Map<string, string>();
    private finalizingMsgIdBySession = new Map<string, string>();
    private turnFinalQuietTimersBySession = new Map<string, NodeJS.Timeout>();
    private readonly expectedMainAgentBySession = new Map<string, string>();
    private readonly mainFinalDelayMs = 5000;
    private readonly pendingMainFinalGateBySession = new Map<string, PendingMainFinalGate>();
    private readonly pendingMainFinalTimerBySession = new Map<string, NodeJS.Timeout>();
    private readonly finishedMainAgentBySession = new Map<string, string>();
    private readonly finishedTurnAtBySession = new Map<string, number>();
    private readonly continuationChainsBySession = new Map<string, ContinuationChainRuntime>();
    private continuationChainSeq = 0;
    private readonly lateContinuationGuardWindowMs = CONTINUATION_TURN_INVARIANTS.reviveTtlMs;
    private readonly sessionIdleReceivedBySession = new Set<string>();
    private turnFinalWaitersBySession = new Map<string, Array<() => void>>();
    private turnFinalResolvedBySession = new Set<string>();
    private turnFinalSourceBySession = new Map<string, EventSource>();
    private appendTurnStateBySession = new Map<string, AppendTurnState>();
    private turnFinishedBySession = new Set<string>();
    private turnRescueTimerBySession = new Map<string, NodeJS.Timeout>();
    private turnRescueRunIdBySession = new Map<string, number>();
    private turnResyncLoopTimerBySession = new Map<string, NodeJS.Timeout>();
    private turnSseDrainTimerBySession = new Map<string, NodeJS.Timeout>();
    private turnSseTextAtBySession = new Map<string, number>();
    private turnSettleAttemptsBySession = new Map<string, number>();
    private turnSettleLastLenBySession = new Map<string, number>();
    private turnSettleStableCountBySession = new Map<string, number>();
    private turnSettleLastFingerprintBySession = new Map<string, string>();
    private turnSettleNoDeltaCountBySession = new Map<string, number>();
    private lockedFinalSettleAttemptsBySession = new Map<string, number>();
    private rescueResumeAtBySession = new Map<string, number>();
    private turnRecoveryModeBySession = new Map<string, 'sse' | 'resync'>();
    private falsePositiveResetCountBySession = new Map<string, number>();
    private watchdogDrainDelayTimerBySession = new Map<string, NodeJS.Timeout>();
    private turnResyncEpochBySession = new Map<string, number>();
    private authoritativeIdleResyncBySession = new Set<string>();
    private toolRunningByMessageId = new Map<string, number>();
    private toolStatusBySession = new Map<string, Map<string, string>>();
    private copilotSpeedMultiplierCache?: CopilotSpeedMultiplierCache;
    private copilotSpeedMultiplierRefreshInFlight?: Promise<CopilotSpeedMultiplierCache>;
    private resyncInFlightBySession = new Map<string, Promise<void>>();
    private resyncCooldownUntilBySession = new Map<string, number>();
    private finalMetaSeenKeysBySession = new Map<string, Set<string>>();
    private phaseSeenKeysBySession = new Map<string, Set<string>>();
    private assistantPhaseByMessageId = new Map<string, 'assistant_progress' | 'assistant_final_candidate' | 'assistant_final_accepted'>();
    private assistantFinalCandidateAtByMessageId = new Map<string, number>();
    private task1Metrics: Task1Metrics = {
        finalAcceptCount: 0,
        finalAcceptLatencyTotalMs: 0,
        falseDoneEvents: 0,
        parentMismatchChecks: 0,
        parentMismatchCount: 0,
        resyncRecoveryAttempts: 0,
        resyncRecoverySuccess: 0
    };
    private questionOverlaySeen = new Set<string>();
    private pendingQuestionsBySession = new Map<string, Map<string, PendingQuestionControl>>();
    private pendingQuestionCallIdsBySession = new Map<string, Set<string>>();
    private async connectRequestReview(sessionId: string): Promise<import('./permissions/PermissionReviewService').PermissionConnection> {
        const conn = await this.getServerConn();
        const backend = this.nativeBackend, binding = this.protocolBinding;
        const directory = backend ? backend.transport.connection.directory : this.getPermissionDirectory(sessionId);
        if (backend && binding) return {
            identity: `${conn.baseUrl}:${binding.generation}`, directory,
            read: async () => { throw new Error('Legacy permission routes unavailable on this backend'); },
            reply: async () => { throw new Error('Legacy permission replies unavailable on this backend'); },
            native: {
                session: id => backend.sessionInfo(id),
                requests: async kind => {
                    if (!binding.isCurrent()) throw new Error('Permission service changed');
                    const discovery = {
                        active: async () => Object.keys(await backend.controls.active()),
                        session: (id: string) => backend.sessions.getSession(id),
                        known: [...(this.permissionOwnersByScope.get(sessionId) ?? []), ...(this.reviewedQuestionsByScope.get(sessionId) ?? []).map(owner => owner.sessionId)],
                    };
                    if (kind === 'question') return (await discoverNativeRequests(sessionId, { ...discovery,
                        global: async () => (await backend.interactions.forms()).filter(form => form.sessionId !== 'global'),
                        owned: (id: string) => backend.interactions.forms(id),
                    })).map(form => ({
                        id: form.id, sessionID: form.sessionId, nativeForm: form,
                    }));
                    return (await discoverNativeRequests(sessionId, { ...discovery,
                        global: () => backend.interactions.permissions(), owned: (id: string) => backend.interactions.permissions(id),
                    })).map(permission => {
                        const source = permission.native.source as { type?: string; messageID?: string; id?: string } | undefined;
                        return { id: permission.id, sessionID: permission.sessionId, permission: permission.action, patterns: [...permission.resources],
                            nativePermission: source === undefined, metadata: permission.native.metadata,
                            ...(source?.type === 'tool' ? { tool: { messageID: source.messageID, callID: source.id } } : {}) };
                    });
                },
                message: (id, messageId) => backend.message(id, messageId),
                respond: async input => {
                    if (!binding.isCurrent()) throw new Error('Permission service changed');
                    if (input.response === 'answer') await backend.interactions.replyForm(input.sessionId, input.requestId, input.answers as Record<string, import('./transport/protocol/V2InteractionAdapter').FormValue>);
                    else if (input.requestId.startsWith('frm_')) await backend.interactions.cancelForm(input.sessionId, input.requestId, 'User rejected this question.');
                    else await backend.interactions.replyPermission(input.sessionId, input.requestId, input.response as PermissionReply);
                },
            },
        };
        const request = async (path: string, body?: unknown) => {
            const response = await this.serverFetch(`${path}?directory=${encodeURIComponent(directory)}`, {
                method: body === undefined ? 'GET' : 'POST',
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            }, { conn, retry: false, retryTransport: false, skipReady: true, timeoutMs: 5000, opName: 'permission.review' });
            if (!response.ok) throw new Error(`Permission request failed: HTTP ${response.status}`);
            return response.json() as Promise<unknown>;
        };
        return { identity: `${conn.baseUrl}:${conn.authHeader}`, directory, read: path => request(path), reply: (path, body) => request(path, body) };
    }
    private readonly permissionReview = new PermissionReviewService(id => this.connectRequestReview(id));
    private readonly questionReview = new PermissionReviewService(id => this.connectRequestReview(id), 'question');

    private pendingPermissionIdsBySession = new Map<string, Set<string>>();
    private permissionOwnersByScope = new Map<string, Set<string>>();
    private ignoredSummaryMessageIdsBySession = new Map<string, Set<string>>();
    private subagentToParentSessionMap = new Map<string, string>();
    private stablePulseRootSessionBySubagent = new Map<string, string>();
    private lateDiffGraceBySession = new Map<string, { expiresAt: number; timer?: ReturnType<typeof setTimeout> }>();
    private changeListEmittedBySession = new Map<string, boolean>();
    private lastTurnCommitBaseBySession = new Map<string, string>();
    private postFinalWatchStateBySession = new Map<string, PostFinalWatchState>();
    private continuationPersistBySession = new Map<string, Promise<void>>();
    private disposePromise?: Promise<void>;
    private readonly resyncCooldownMs = 5000;
    private readonly silenceWindowMs = 1800;
    private readonly finalQuietWindowMs = 300;
    private readonly finalBackfillDeltaMs = 500;
    private readonly lateDiffGraceMs = 500;
    private readonly rescueStartDelayMs = 20000;
    private readonly resyncLoopDelayMs = 20000;
    private readonly sseDrainQuietMs = 800;
    private readonly sseDrainPass2DelayMs = 1000;
    private readonly settleNoDeltaThreshold = 3;
    private readonly lockedFinalSettleMaxAttempts = 3;
    private readonly watchdogDrainDelayMs = 10000;
    private readonly autoResumePrompt = '[OC_UI_AUTORESUME v1]\nRe-read the last user request and finish the remaining steps.';
    private readonly stopContinuationPrompt = '/stop-continuation';
    private readonly maxContinuationCountPerOriginalTurn = CONTINUATION_TURN_INVARIANTS.maxContinuationsPerOriginalTurn;
    private readonly continuationBootstrapBufferWindowMs = CONTINUATION_TURN_INVARIANTS.reviveBootstrapBufferWindowMs;
    private readonly continuationOrphanCleanupTimeoutMs = CONTINUATION_TURN_INVARIANTS.orphanCleanupTimeoutMs;
    private readonly autoResumeEpochThreshold = 5;
    private readonly autoResumeStallMs = 100000;
    private readonly autoResumeWarnMs = 180000;
    private readonly toolRunningAutoResumeMs = 180000;
    private serverStatus: ServerStatus = 'connected';
    private serverStatusHandler?: (status: ServerStatus, reason?: string) => void;
    private eventStreamFailureInFlight = false;
    private lastRestartAt = 0;
    private restartWindowStart = 0;
    private restartAttemptCount = 0;
    private readonly restartCooldownMs = 60000;
    private readonly maxRestartsPerWindow = 3;
    private readonly turnAnchorOverrideWindowMs = 120000;
    private readonly groupedResyncActivityEnabled = false;
    private readonly replayMirroredChangeIdsBySession = new Map<string, Set<string>>();

    public resetSessionState(options?: { preserveInFlightSessionIds?: ReadonlySet<string> }): void {
        const preserveInFlightSessionIds = options?.preserveInFlightSessionIds;
        const retainedTurnStateBySession = new Map<string, TurnState>();
        const retainedFinalWaitersBySession = new Map<string, Array<() => void>>();
        const retainedUserAnchorBySession = new Map<string, string>();
        const retainedAssistantAnchorBySession = new Map<string, string>();
        const retainedPendingTurnChangesBySession = new Map<string, PendingTurnChanges>();
        const retainedTurnWriteStateBySession = new Map<string, { turnKey: string; hasWrites: boolean }>();
        const retainedMessageIdAliasBySession = new Map<string, Map<string, string>>();
        const retainedAssistantMessageIds = new Set<string>();
        const retainedAssistantTextLengths = new Map<string, number>();
        const retainedAssistantTextLengthsByPart = new Map<string, number>();
        const retainedNativeTextDeltaLengthsByPart = new Map<string, number>();
        const retainedAssistantTextById = new Map<string, string>();
        const retainedAssistantHasDelta = new Set<string>();
        const retainedAssistantStatusCleared = new Set<string>();
        const retainedTurnStartedAtBySession = new Map<string, number>();
        const retainedTurnProcessingPausedAtBySession = new Map<string, number>();
        const retainedTurnProcessingPausedMsBySession = new Map<string, number>();
        const retainedFinalizingMsgIdBySession = new Map<string, string>();
        const retainedTurnFinalMsgIdBySession = new Map<string, string>();
        const retainedTurnFinalAtBySession = new Map<string, number>();
        const retainedTurnFinalSourceBySession = new Map<string, EventSource>();
        const retainedTurnFinalResolvedBySession = new Set<string>();
        if (preserveInFlightSessionIds?.size) {
            for (const sessionId of preserveInFlightSessionIds) {
                if (typeof sessionId !== 'string' || !sessionId) continue;
                const turnState = this.turnStateBySession.get(sessionId);
                if (turnState) {
                    // Selection must preserve the identity captured by pending native reads
                    // and the original send's terminal-error/completion continuation.
                    retainedTurnStateBySession.set(sessionId, turnState);
                }
                const waiters = this.turnFinalWaitersBySession.get(sessionId);
                if (waiters) retainedFinalWaitersBySession.set(sessionId, waiters);
                const userAnchor = this.currentTurnUserMsgIdBySession.get(sessionId);
                if (userAnchor) retainedUserAnchorBySession.set(sessionId, userAnchor);
                const assistantAnchor = this.currentTurnAssistantMsgIdBySession.get(sessionId);
                if (assistantAnchor) retainedAssistantAnchorBySession.set(sessionId, assistantAnchor);
                const assistantMessageIds = [
                    turnState?.assistantMsgId,
                    turnState?.lastResolvedAssistantMsgId,
                    this.currentTurnAssistantMsgIdBySession.get(sessionId),
                    this.pendingAssistantMsgIdBySession.get(sessionId),
                    this.finalizingMsgIdBySession.get(sessionId),
                    this.turnFinalMsgIdBySession.get(sessionId),
                ];
                for (const messageId of assistantMessageIds) {
                    if (typeof messageId === 'string' && messageId) {
                        retainedAssistantMessageIds.add(messageId);
                    }
                }
                const pendingChanges = this.pendingTurnChangesBySession.get(sessionId);
                if (pendingChanges) {
                    retainedPendingTurnChangesBySession.set(sessionId, {
                        ...pendingChanges,
                        changes: [...pendingChanges.changes],
                    });
                }
                const writeState = this.turnWriteStateBySession.get(sessionId);
                if (writeState) {
                    retainedTurnWriteStateBySession.set(sessionId, { ...writeState });
                }
                const aliasMap = this.messageIdAliasBySession.get(sessionId);
                if (aliasMap) {
                    retainedMessageIdAliasBySession.set(sessionId, new Map(aliasMap));
                }
                const turnStartedAt = this.currentTurnStartedAtBySession.get(sessionId);
                if (typeof turnStartedAt === 'number' && Number.isFinite(turnStartedAt) && turnStartedAt > 0) {
                    retainedTurnStartedAtBySession.set(sessionId, turnStartedAt);
                }
                const pausedAt = this.turnProcessingPausedAtBySession.get(sessionId);
                if (typeof pausedAt === 'number' && Number.isFinite(pausedAt) && pausedAt > 0) {
                    retainedTurnProcessingPausedAtBySession.set(sessionId, pausedAt);
                }
                const pausedMs = this.turnProcessingPausedMsBySession.get(sessionId);
                if (typeof pausedMs === 'number' && Number.isFinite(pausedMs) && pausedMs >= 0) {
                    retainedTurnProcessingPausedMsBySession.set(sessionId, pausedMs);
                }
                const finalizingMsgId = this.finalizingMsgIdBySession.get(sessionId);
                if (finalizingMsgId) {
                    retainedFinalizingMsgIdBySession.set(sessionId, finalizingMsgId);
                }
                const turnFinalMsgId = this.turnFinalMsgIdBySession.get(sessionId);
                if (turnFinalMsgId) {
                    retainedTurnFinalMsgIdBySession.set(sessionId, turnFinalMsgId);
                }
                const turnFinalAt = this.turnFinalAtBySession.get(sessionId);
                if (typeof turnFinalAt === 'number' && Number.isFinite(turnFinalAt) && turnFinalAt > 0) {
                    retainedTurnFinalAtBySession.set(sessionId, turnFinalAt);
                }
                const turnFinalSource = this.turnFinalSourceBySession.get(sessionId);
                if (turnFinalSource) {
                    retainedTurnFinalSourceBySession.set(sessionId, turnFinalSource);
                }
                if (this.turnFinalResolvedBySession.has(sessionId)) {
                    retainedTurnFinalResolvedBySession.add(sessionId);
                }
            }
            for (const messageId of retainedAssistantMessageIds) {
                const textLength = this.assistantTextLengths.get(messageId);
                if (textLength !== undefined) retainedAssistantTextLengths.set(messageId, textLength);
                const text = this.assistantTextById.get(messageId);
                if (text !== undefined) retainedAssistantTextById.set(messageId, text);
                if (this.assistantHasDelta.has(messageId)) retainedAssistantHasDelta.add(messageId);
                if (this.assistantStatusCleared.has(messageId)) retainedAssistantStatusCleared.add(messageId);
            }
            for (const [partKey, textLength] of this.assistantTextLengthsByPart) {
                const separatorIndex = partKey.indexOf(':');
                const messageId = separatorIndex >= 0 ? partKey.slice(0, separatorIndex) : partKey;
                if (retainedAssistantMessageIds.has(messageId)) {
                    retainedAssistantTextLengthsByPart.set(partKey, textLength);
                }
            }
        }
        for (const [key, length] of this.nativeTextDeltaLengthsByPart) {
            if (retainedAssistantMessageIds.has(key.slice(0, key.indexOf(':')))) retainedNativeTextDeltaLengthsByPart.set(key, length);
        }
        const subagentMapCount = this.subagentToParentSessionMap.size;
        const stablePulseRootCount = this.stablePulseRootSessionBySubagent.size;
        if (subagentMapCount > 0 || stablePulseRootCount > 0) {
            this.logUiDebug(`[EXT][SUBAGENT_ROUTE] phase=clear scope=global-reset parentSessionId=* agentSessionId=* displayTarget=parent reason=resetSessionState subagentMappings=${subagentMapCount} stablePulseRoots=${stablePulseRootCount}`);
        }
        this.currentSessionId = undefined;
        this.messageIndexById.clear();
        this.messageOrder = [];
        this.messageIndexByIdBySession.clear();
        this.messageOrderBySession.clear();
        this.messageIdAliasBySession.clear();
        this.nextMessageIndex = 0;
        this.internalMessageSeq = 0;
        this.seqCounter = 0;
        this.revertedSegmentBySession.clear();
        this.turnStateBySession.clear();
        this.pendingTurnChangesBySession.clear();
        this.turnWriteStateBySession.clear();
        this.sessionUndoEnabled.clear();
        this.assistantTextLengths.clear();
        this.assistantTextLengthsByPart.clear();
        this.nativeTextDeltaLengthsByPart = retainedNativeTextDeltaLengthsByPart;
        this.assistantTextById.clear();
        this.assistantHasDelta.clear();
        this.assistantStatusCleared.clear();
        for (const [messageId, textLength] of retainedAssistantTextLengths) {
            this.assistantTextLengths.set(messageId, textLength);
        }
        for (const [partKey, textLength] of retainedAssistantTextLengthsByPart) {
            this.assistantTextLengthsByPart.set(partKey, textLength);
        }
        for (const [messageId, text] of retainedAssistantTextById) {
            this.assistantTextById.set(messageId, text);
        }
        for (const messageId of retainedAssistantHasDelta) {
            this.assistantHasDelta.add(messageId);
        }
        for (const messageId of retainedAssistantStatusCleared) {
            this.assistantStatusCleared.add(messageId);
        }
        this.messageRoleById.clear();
        this.lastCwdBySession.clear();
        this.canceledActiveTurnBySession.clear();
        this.activeTurnOpIdBySession.clear();
        this.pendingUserMsgIdBySession.clear();
        this.pendingAssistantMsgIdBySession.clear();
        this.currentTurnUserMsgIdBySession.clear();
        this.displayTurnUserMsgIdBySession.clear();
        this.hiddenControlUserMsgIdsBySession.clear();
        this.hiddenControlAssistantMsgIdsBySession.clear();
        this.pendingStopContinuationUserBySession.clear();
        this.currentTurnAssistantMsgIdBySession.clear();
        this.currentTurnStartedAtBySession.clear();
        this.turnProcessingPausedAtBySession.clear();
        this.turnProcessingPausedMsBySession.clear();
        this.lastSseAtBySession.clear();
        this.lastObservedMsgIdBySession.clear();
        this.lastProgressAtBySession.clear();
        this.lastProgressKeyBySession.clear();
        this.noProgressEpochsBySession.clear();
        this.noProgressSinceBySession.clear();
        this.autoResumeCountBySession.clear();
        this.stallWarnedBySession.clear();
        this.awaitingAutoResumeUserAnchorBySession.clear();
        this.clearSilenceTimers();
        this.clearTurnFinals();
        this.turnFinalResolvedBySession.clear();
        this.turnFinalSourceBySession.clear();
        if (this.appendTurnStateBySession.size) {
            this.logUiDebug(`[EXT][APPEND_RETAIN] preserved sessions=${this.appendTurnStateBySession.size} reason=resetSessionState`);
        }
        this.clearRescueTimers();
        this.clearResyncLoopTimers();
        this.clearSseDrainTimers();
        this.turnSseTextAtBySession.clear();
        this.turnSettleAttemptsBySession.clear();
        this.turnSettleLastLenBySession.clear();
        this.turnSettleStableCountBySession.clear();
        this.turnSettleLastFingerprintBySession.clear();
        this.turnSettleNoDeltaCountBySession.clear();
        this.lockedFinalSettleAttemptsBySession.clear();
        this.rescueResumeAtBySession.clear();
        this.turnRecoveryModeBySession.clear();
        this.turnResyncEpochBySession.clear();
        this.authoritativeIdleResyncBySession.clear();
        this.toolRunningByMessageId.clear();
        this.toolStatusBySession.clear();
        this.resyncInFlightBySession.clear();
        this.resyncCooldownUntilBySession.clear();
        this.finalMetaSeenKeysBySession.clear();
        this.phaseSeenKeysBySession.clear();
        this.assistantPhaseByMessageId.clear();
        this.assistantFinalCandidateAtByMessageId.clear();
        this.task1Metrics = {
            finalAcceptCount: 0,
            finalAcceptLatencyTotalMs: 0,
            falseDoneEvents: 0,
            parentMismatchChecks: 0,
            parentMismatchCount: 0,
            resyncRecoveryAttempts: 0,
            resyncRecoverySuccess: 0
        };
        this.questionOverlaySeen.clear();
        this.reviewedQuestionsByScope.clear();
        this.pendingQuestionsBySession.clear();
        this.pendingQuestionCallIdsBySession.clear();
        this.pendingPermissionIdsBySession.clear();
        this.permissionOwnersByScope.clear();
        this.ignoredSummaryMessageIdsBySession.clear();
        this.subagentToParentSessionMap.clear();
        this.stablePulseRootSessionBySubagent.clear();
        for (const entry of this.lateDiffGraceBySession.values()) {
            if (entry.timer) {
                clearTimeout(entry.timer);
            }
        }
        this.lateDiffGraceBySession.clear();
        this.changeListEmittedBySession.clear();
        this.postFinalWatchStateBySession.clear();
        this.replayMirroredChangeIdsBySession.clear();
        for (const timer of this.watchdogDrainDelayTimerBySession.values()) {
            clearTimeout(timer);
        }
        this.watchdogDrainDelayTimerBySession.clear();
        this.falsePositiveResetCountBySession.clear();
        this.lockedFinalSettleAttemptsBySession.clear();
        let retainedClientTurnBindingSessions = 0;
        for (const sessionId of preserveInFlightSessionIds || []) {
            if (typeof sessionId !== 'string' || !sessionId) continue;
            let restored = false;
            const turnState = retainedTurnStateBySession.get(sessionId);
            if (turnState) {
                this.turnStateBySession.set(sessionId, turnState);
                restored = true;
            }
            const waiters = retainedFinalWaitersBySession.get(sessionId);
            if (waiters) this.turnFinalWaitersBySession.set(sessionId, waiters);
            const userAnchor = retainedUserAnchorBySession.get(sessionId);
            if (userAnchor) this.currentTurnUserMsgIdBySession.set(sessionId, userAnchor);
            const assistantAnchor = retainedAssistantAnchorBySession.get(sessionId);
            if (assistantAnchor) this.currentTurnAssistantMsgIdBySession.set(sessionId, assistantAnchor);
            const pendingChanges = retainedPendingTurnChangesBySession.get(sessionId);
            if (pendingChanges) {
                this.pendingTurnChangesBySession.set(sessionId, pendingChanges);
                restored = true;
            }
            const writeState = retainedTurnWriteStateBySession.get(sessionId);
            if (writeState) {
                this.turnWriteStateBySession.set(sessionId, writeState);
                restored = true;
            }
            const aliasMap = retainedMessageIdAliasBySession.get(sessionId);
            if (aliasMap) {
                this.messageIdAliasBySession.set(sessionId, aliasMap);
                restored = true;
            }
            const turnStartedAt = retainedTurnStartedAtBySession.get(sessionId);
            if (turnStartedAt !== undefined) {
                this.currentTurnStartedAtBySession.set(sessionId, turnStartedAt);
                restored = true;
            }
            const pausedAt = retainedTurnProcessingPausedAtBySession.get(sessionId);
            if (pausedAt !== undefined) {
                this.turnProcessingPausedAtBySession.set(sessionId, pausedAt);
                restored = true;
            }
            const pausedMs = retainedTurnProcessingPausedMsBySession.get(sessionId);
            if (pausedMs !== undefined) {
                this.turnProcessingPausedMsBySession.set(sessionId, pausedMs);
                restored = true;
            }
            const finalizingMsgId = retainedFinalizingMsgIdBySession.get(sessionId);
            if (finalizingMsgId) {
                this.finalizingMsgIdBySession.set(sessionId, finalizingMsgId);
                restored = true;
            }
            const turnFinalMsgId = retainedTurnFinalMsgIdBySession.get(sessionId);
            if (turnFinalMsgId) {
                this.turnFinalMsgIdBySession.set(sessionId, turnFinalMsgId);
                restored = true;
            }
            const turnFinalAt = retainedTurnFinalAtBySession.get(sessionId);
            if (turnFinalAt !== undefined) {
                this.turnFinalAtBySession.set(sessionId, turnFinalAt);
                restored = true;
            }
            const turnFinalSource = retainedTurnFinalSourceBySession.get(sessionId);
            if (turnFinalSource) {
                this.turnFinalSourceBySession.set(sessionId, turnFinalSource);
                restored = true;
            }
            if (retainedTurnFinalResolvedBySession.has(sessionId)) {
                this.turnFinalResolvedBySession.add(sessionId);
                restored = true;
            } else if (finalizingMsgId && turnFinalAt !== undefined) {
                // Session selection resets all settle timers. Re-arm the accepted
                // final so a switch during the quiet window cannot strand the
                // turn after the one-shot finish=stop event has already passed.
                this.scheduleTurnFinalQuiet(sessionId);
            }
            if (waiters?.length && !this.turnFinalResolvedBySession.has(sessionId)) {
                this.startRescueTimer(sessionId);
            }
            if (restored) retainedClientTurnBindingSessions += 1;
        }
        if (retainedClientTurnBindingSessions) {
            this.logUiDebug(`[EXT][APPEND_RETAIN] preserved clientTurnBinding sessions=${retainedClientTurnBindingSessions} reason=resetSessionState`);
        }
    }

    private readonly supervisorExperiment?: SupervisorExperiment;
    private supervisorIngress?: SupervisorNotificationIngress;
    private normalSupervisor?: NormalSupervisorIntegration;
    private supervisorAssistantObserver?: SupervisorAssistantObserver;
    private supervisorActivityHandler?: (activity: SupervisorAssistantActivity) => Promise<'start' | 'continue' | 'drop'>;
    private supervisorMessageGuard?: (source: Readonly<NotificationIdentity>) => boolean;
    private supervisorHistoryHandler?: (source: Readonly<NotificationIdentity>) => Promise<void>;
    private readonly supervisorClassificationBlocked = new Set<string>();
    private readonly supervisorRoundUnresolved = new Set<string>();

    constructor(options?: { supervisorDevelopment?: boolean; supervisorDescriptorPath?: string; normalSupervisorStore?: NormalSupervisorLaunchStore; serviceRecords?: OpenCodeServiceRecordStore }) {
        if (options?.supervisorDevelopment && vscode.workspace.getConfiguration('opencode').get<boolean>('experimentalSupervisor', false)) {
            this.supervisorExperiment = new SupervisorExperiment(options.supervisorDescriptorPath || process.env.OPENCODE_GUI_SUPERVISOR_DESCRIPTOR || '');
            this.supervisorAssistantObserver = new SupervisorAssistantObserver(
                (sessionId, messageId) => this.supervisorExperiment!.lookupNotification(sessionId, messageId));
            this.supervisorIngress = new SupervisorNotificationIngress(
                (sessionId, messageId) => this.supervisorExperiment!.lookupNotification(sessionId, messageId),
                sessionId => {
                    if (this.supervisorClassificationBlocked.has(sessionId)) return;
                    this.supervisorClassificationBlocked.add(sessionId);
                    this.logUiDebug('Supervisor notification classification unavailable; reload isolated window: ' + sessionId);
                });
        }
        this.modelQuotaService = new ModelQuotaService({
            log: (message) => this.logUiDebug(message),
            loadOpenAIAccount: async () => this.nativeBackend
                ? this.nativeBackend.controls.openAIQuotaAccount() : undefined,
        });
        this.commandResolver = new OpenCodeCommandResolver((message) => OpenCodeClient.outputChannel.appendLine(message));
        this.processRunner = new OpenCodeProcessRunner({
            resolver: this.commandResolver,
            getCwd: () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd(),
            log: (message) => OpenCodeClient.outputChannel.appendLine(message),
        });
        this.serverLocks = new OpenCodeServerLockStore({
            getWorkspaceRoot: () => this.workspaceRoot,
            log: (message) => this.logUiDebug(message),
        });
        this.serverProcessManager = new OpenCodeServerProcess({ windowsJob: options?.serviceRecords && process.platform === 'win32'
            ? new WindowsServiceJob(path.join(__dirname, 'native', 'ServiceJob.exe')) : options?.serviceRecords && process.platform === 'linux' ? new LinuxServiceOwner(options.serviceRecords.operationDirectory()) : undefined });
        this.serverController = new OpenCodeServerController({
            locks: this.serverLocks,
            process: this.serverProcessManager,
            ownedRecords: this.supervisorExperiment ? undefined : options?.serviceRecords,
            activity: connection => queryServiceActivity(connection, fetch, this.nativeBackend),
            connectionChanged: () => { this.invalidateBackend(); this.normalSupervisor?.invalidateServiceConnection(); },
            buildServeSpawn: (args) => this.buildServeSpawn(args),
            prepareSupervisorLaunch: options?.normalSupervisorStore ? (lock, serviceId) =>
                vscode.workspace.getConfiguration('opencode').get<boolean>('supervisor.enabled', false)
                    ? options.normalSupervisorStore!.prepare(lock, serviceId) : Promise.resolve(undefined) : undefined,
            fetchHealth: (conn, timeoutMs) => this.serverFetch(
                '/global/health',
                { method: 'GET' },
                { opName: 'health', retry: false, timeoutMs, conn, skipReady: true },
            ),
            probeHealth: (connection, timeoutMs) => probeServerHealth(connection, timeoutMs),
            stopEventStream: () => this.eventStream?.stop(),
            log: (message) => this.logUiDebug(message),
            showError: (message) => { void vscode.window.showErrorMessage(message); },
        });
        this.httpClient = new OpenCodeHttpClient({
            waitUntilReady: () => this.serverController.waitUntilReady(),
            getConnection: (forceRefresh) => this.getServerConn(forceRefresh),
            migrateUnauthorized: (lock) => this.serverController.migratePort(lock, '401'),
            recoverTransport: () => this.ensureServer(),
            log: (message) => this.logUiDebug(message),
        });
        this.eventStream = new OpenCodeEventStream({
            open: async (signal) => {
                await this.bindBackend();
                return this.serverFetch(this.protocolBinding?.native ? '/api/event' : '/event', { method: 'GET', signal }, { opName: 'event', retry: false, noTimeout: true });
            },
            onPayload: (payload) => this.handleServerEvent(payload),
            onOpen: () => {
                this.updateServerStatus('connected', 'event-stream-open');
                this.reportServiceRecovery();
            },
            onClosed: () => {
                this.invalidateBackend();
                this.logUiDebug('EXT: event.closed');
                this.triggerImmediateResyncForAwaitingFinals('event-stream-close');
            },
            onError: (failureCount) => {
                this.updateServerStatus('reconnecting', 'event-stream-error');
                this.logUiDebug(`EXT: event.fail | count=${failureCount}`);
                this.triggerImmediateResyncForAwaitingFinals('event-stream-error');
            },
            onRepeatedFailure: () => { void this.handleEventStreamFailure(); },
        });
        this.workspaceRoot = this.resolveWorkspaceRoot();
        if (!this.supervisorExperiment && options?.normalSupervisorStore) {
            this.normalSupervisor = new NormalSupervisorIntegration(options.normalSupervisorStore, () => this.getServerConn());
            this.normalSupervisor.setEnabled(vscode.workspace.getConfiguration('opencode').get<boolean>('supervisor.enabled', false));
            this.bindNormalSupervisorClassification();
        }
        this.gitUndo = new GitUndoEngine(this.workspaceRoot, (message) => this.logUiDebug(message));
    }

    public isSupervisorExperiment(): boolean { return Boolean(this.supervisorExperiment); }
    public hasSupervisorSupport(): boolean { return Boolean(this.supervisorIntegration); }
    private get supervisorIntegration() { return this.supervisorExperiment ?? this.normalSupervisor; }
    public getSupervisorStatus() { return this.normalSupervisor?.status(); }
    public setNormalSupervisorEnabled(enabled: boolean): void { this.normalSupervisor?.setEnabled(enabled); }
    private bindNormalSupervisorClassification(): void {
        const integration = this.normalSupervisor;
        if (!integration) return;
        this.supervisorAssistantObserver = new SupervisorAssistantObserver((session, message) => integration.lookupNotification(session, message));
        this.supervisorIngress = new SupervisorNotificationIngress((session, message) => integration.lookupNotification(session, message),
            () => this.logUiDebug('Supervisor classification unavailable for one message'), false);
    }

    public setSupervisorRoundHandlers(activity: (event: SupervisorAssistantActivity) => Promise<'start' | 'continue' | 'drop'>,
        history: (source: Readonly<NotificationIdentity>) => Promise<void>,
        accepts: (source: Readonly<NotificationIdentity>) => boolean): void {
        if (!this.supervisorIntegration) return;
        this.supervisorActivityHandler = activity;
        this.supervisorHistoryHandler = history;
        this.supervisorMessageGuard = accepts;
    }
    public setSupervisorRoundUnresolved(sessionId: string, value: boolean): void {
        if (!this.supervisorIntegration) return;
        if (value) this.supervisorRoundUnresolved.add(sessionId); else this.supervisorRoundUnresolved.delete(sessionId);
    }
    public getSupervisorParentExecution(sessionId: string): ParentExecution {
        const key = this.turnStateBySession.get(sessionId)?.pendingUserLocalKey;
        return key && !this.turnFinishedBySession.has(sessionId) ? { kind: 'active', executionId: key } : { kind: 'terminal' };
    }
    public startSupervisorRound(round: SupervisorRound, source: Readonly<NotificationIdentity>): void {
        if (!this.supervisorIntegration || round.sessionId !== source.parentSessionId) throw new Error('Invalid supervisor round owner');
        this.activeTurnOpIdBySession.delete(round.sessionId);
        this.currentTurnStartedAtBySession.set(round.sessionId, round.startedAt);
        // Backend parent identity is required for final acceptance; it is never a
        // display user or append identity. The provider already started the turn.
        this.setCurrentTurnUserMsgId(round.sessionId, source.messageId, 'supervisor-notification-parent');
    }
    private async prepareSupervisorHistory(sessionId: string, messages: unknown[]): Promise<void> {
        await this.supervisorIntegration?.prepareHistory(sessionId, messages);
        if (!this.supervisorHistoryHandler) return;
        for (const message of messages) {
            const info = (message as { info?: { role?: string; parentID?: string } })?.info;
            if (info?.role !== 'assistant' || typeof info.parentID !== 'string') continue;
            const source = this.supervisorIntegration?.knownNotification(sessionId, info.parentID);
            if (source) await this.supervisorHistoryHandler(source);
        }
    }

    public getTrustedSupervisorNotification(sessionId: string, messageId: string) {
        return this.supervisorIntegration?.knownNotification(sessionId, messageId);
    }

    private readonly supervisorReadDiagnostics = new Map<string, string>();
    private reportSupervisorRead(sessionId: string, result: string, reason: string, started: number): void {
        const state = this.normalSupervisor?.status() ?? 'isolated';
        const stage = this.normalSupervisor?.diagnostic() ?? 'isolated';
        const key = `${result}:${state}:${stage}:${reason}`;
        if (this.supervisorReadDiagnostics.get(sessionId) === key) return;
        if (this.supervisorReadDiagnostics.size >= 128) this.supervisorReadDiagnostics.clear();
        this.supervisorReadDiagnostics.set(sessionId, key);
        this.logUiDebug(`EXT: supervisor.observation | sessionId=${sessionId} | result=${result} | connection=${state} | stage=${stage} | reason=${reason} | elapsedMs=${Date.now() - started}`);
    }
    /** Authenticated process facts do not depend on chat-message attribution. */
    public async readSupervisorProcessState(sessionId: string) {
        const started = Date.now();
        const result = await (this.supervisorIntegration?.read(sessionId) ?? { status: 'unavailable' as const, reason: 'read_failed' as const });
        this.reportSupervisorRead(sessionId, result.status, result.status === 'observed' ? 'none' : result.reason, started);
        return result;
    }
    public async readSupervisorState(sessionId: string) {
        const started = Date.now();
        if (this.supervisorClassificationBlocked.has(sessionId) || this.supervisorRoundUnresolved.has(sessionId)) {
            this.reportSupervisorRead(sessionId, 'unavailable', this.supervisorClassificationBlocked.has(sessionId) ? 'classification_blocked' : 'round_unresolved', started);
            return { status: 'unavailable' as const, reason: 'read_failed' as const };
        }
        const workspace = this.workspaceRoot;
        const result = await (this.supervisorIntegration?.read(sessionId) ?? { status: 'unavailable' as const, reason: 'read_failed' as const });
        this.reportSupervisorRead(sessionId, result.status, result.status === 'observed' ? 'none' : result.reason, started);
        if (result.status !== 'observed' || !result.view.tasks.some(t => !t.title && t.childSessionId)) return result;
        const connection = await this.getServerConn();
        if (workspace !== this.workspaceRoot) return { status: 'unavailable' as const, reason: 'read_failed' as const };
        const view = await fillSupervisorTitles(result.view, async id => {
            if (this.nativeBackend) return this.nativeBackend.sessionInfo(id);
            const response = await this.serverFetch(`/session/${encodeURIComponent(id)}`, {}, {
                conn: connection, retry: false, retryTransport: false, skipReady: true, timeoutMs: 1500,
            });
            if (!response.ok) throw new Error('Session title unavailable');
            return response.json();
        });
        if (workspace !== this.workspaceRoot) return { status: 'unavailable' as const, reason: 'read_failed' as const };
        return { status: 'observed' as const, view };
    }

    public getWorkspaceRoot(): string {
        return this.workspaceRoot;
    }

    public setWorkspaceRoot(newRoot: string): void {
        if (!newRoot || newRoot === this.workspaceRoot) return;
        this.workspaceRoot = newRoot;
        this.invalidateBackend();
        this.gitUndo = new GitUndoEngine(this.workspaceRoot, (message) => this.logUiDebug(message));
        this.gitUndoAvailable = false;
        this.supervisorIngress?.dispose();
        this.supervisorAssistantObserver?.dispose();
        this.supervisorExperiment?.dispose();
        this.normalSupervisor?.resetWorkspace();
        this.bindNormalSupervisorClassification();
        this.serverController.resetForWorkspaceChange();
    }

    public getServerPid(): number | undefined {
        return this.supervisorExperiment ? undefined : this.serverController.getPid();
    }


    public setStorage(storage: vscode.Memento): void {
        this.storage = storage;
    }

    public async ensureServer(): Promise<void> {
        if (this.supervisorExperiment) await this.supervisorExperiment.ensure(this.workspaceRoot);
        else {
            await this.serverController.ensure(this.workspaceRoot);
            await this.serverController.waitUntilReady();
        }
        await this.bindBackend();
        if (!this.eventStream.isActive()) {
            this.connectEventStream();
        }
    }

    public setUiDebugChannel(channel: vscode.OutputChannel): void {
        this.uiDebugChannel = channel;
    }

    public async initGitUndo(): Promise<GitCapabilities> {
        if (!this.gitUndo) {
            return { gitAvailable: false, reason: 'missing-engine' };
        }
        const capabilities = await this.gitUndo.detectGitCapabilities();
        this.gitUndoAvailable = Boolean(capabilities.gitAvailable);
        return capabilities;
    }

    public async ensureBaselineReady(sessionId: string, turnKey?: string): Promise<{ ok: boolean; reason?: string }> {
        return this.getWorkspaceMutationGate().admit(async()=>{
            if (!this.gitUndoAvailable || !this.gitUndo) {
                return { ok: false, reason: 'git-unavailable' };
            }
            try {
                return await this.gitUndo.ensureBaselineReady(sessionId, turnKey);
            } catch (error) {
                this.logUiDebug(`baseline.failed | sessionId=${sessionId} err=${String(error)}`);
                return { ok: false, reason: 'baseline-initialization-failed' };
            }
        });
    }

    public async ensureBaselineForTurn(turnKey: string): Promise<{ ok: boolean; reason?: string }> {
        return this.getWorkspaceMutationGate().admit(async()=>{
            if (!this.gitUndoAvailable || !this.gitUndo) {
                return { ok: false, reason: 'git-unavailable' };
            }
            try {
                return await this.gitUndo.ensureBaselineForTurn(turnKey);
            } catch (error) {
                this.logUiDebug(`baseline.failed | turnKey=${turnKey} err=${String(error)}`);
                return { ok: false, reason: 'baseline-initialization-failed' };
            }
        });
    }

    public isGitUndoEnabled(): boolean {
        return this.gitUndoAvailable;
    }

    public setSessionUndoEnabled(sessionId: string, enabled: boolean): void {
        if (!sessionId) return;
        this.sessionUndoEnabled.set(sessionId, enabled);
    }

    public isSessionUndoEnabled(sessionId: string | undefined): boolean {
        if (!sessionId) return false;
        if (!this.gitUndoAvailable) return false;
        if (!this.sessionUndoEnabled.has(sessionId)) return true;
        return this.sessionUndoEnabled.get(sessionId) !== false;
    }

    public setPendingAssistantTmpKey(sessionId: string, tmpKey: string): void {
        if (!sessionId || !tmpKey) return;
        if (!tmpKey.startsWith('tmp:') && !tmpKey.startsWith('local-')) return;
        const existing = this.turnStateBySession.get(sessionId);
        if (existing) {
            existing.pendingAssistantTmpKey = tmpKey;
            return;
        }
        this.turnStateBySession.set(sessionId, {
            pendingUserLocalKey: undefined,
            pendingAssistantTmpKey: tmpKey,
            assistantMsgId: undefined,
            exportInFlight: false,
            exportResolved: false,
            resolvedUserMsgId: undefined,
            lastResolvedAssistantMsgId: undefined,
            turnMessageIds: new Set()
        });
    }

    private logUiDebug(message: string): void {
        if (this.uiDebugChannel) {
            this.uiDebugChannel.appendLine(message);
        }
    }

    public setServerStatusHandler(handler: (status: ServerStatus, reason?: string) => void): void {
        this.serverStatusHandler = handler;
        handler(this.serverStatus, 'init');
    }

    private updateServerStatus(status: ServerStatus, reason?: string): void {
        if (this.serverStatus === status) return;
        this.serverStatus = status;
        this.serverStatusHandler?.(status, reason);
    }

    private clearSilenceTimer(sessionId: string): void {
        const timer = this.silenceTimerBySession.get(sessionId);
        if (timer) {
            clearTimeout(timer);
            this.silenceTimerBySession.delete(sessionId);
        }
    }

    private clearSilenceTimers(): void {
        for (const timer of this.silenceTimerBySession.values()) {
            clearTimeout(timer);
        }
        this.silenceTimerBySession.clear();
    }

    private clearTurnFinals(): void {
        for (const timer of this.turnFinalQuietTimersBySession.values()) {
            clearTimeout(timer);
        }
        this.turnFinalQuietTimersBySession.clear();
        for (const timer of this.pendingMainFinalTimerBySession.values()) {
            clearTimeout(timer);
        }
        this.pendingMainFinalTimerBySession.clear();
        this.pendingMainFinalGateBySession.clear();
        this.finishedMainAgentBySession.clear();
        this.finishedTurnAtBySession.clear();
        this.turnFinalAtBySession.clear();
        this.turnFinalMsgIdBySession.clear();
        this.finalizingMsgIdBySession.clear();
        this.turnFinalWaitersBySession.clear();
    }

    private clearRescueTimers(): void {
        for (const timer of this.turnRescueTimerBySession.values()) {
            clearTimeout(timer);
        }
        this.turnRescueTimerBySession.clear();
        this.turnRescueRunIdBySession.clear();
    }

    private clearResyncLoopTimers(): void {
        for (const timer of this.turnResyncLoopTimerBySession.values()) {
            clearTimeout(timer);
        }
        this.turnResyncLoopTimerBySession.clear();
    }

    private clearSseDrainTimers(): void {
        for (const timer of this.turnSseDrainTimerBySession.values()) {
            clearTimeout(timer);
        }
        this.turnSseDrainTimerBySession.clear();
    }

    private async delay(ms: number): Promise<void> {
        await new Promise((resolve) => setTimeout(resolve, ms));
    }

    public async waitForTurnAssistantMsgId(sessionId: string, timeoutMs = 500): Promise<string | undefined> {
        const timeout = Math.max(0, Number.isFinite(timeoutMs) ? timeoutMs : 500);
        const deadline = Date.now() + timeout;
        do {
            const assistantMsgId = this.getTurnAssistantMsgId(sessionId);
            if (typeof assistantMsgId === 'string' && assistantMsgId.startsWith('msg_')) {
                return assistantMsgId;
            }
            const remaining = deadline - Date.now();
            if (remaining <= 0) break;
            await this.delay(Math.min(50, remaining));
        } while (Date.now() <= deadline);
        this.logUiDebug(`EXT: chatdone.guard.timeout | sessionId=${sessionId} | timeoutMs=${timeout}`);
        return undefined;
    }

    public async waitForSessionIdleGate(
        sessionId: string,
        options?: { sseWaitMs?: number; pollEveryMs?: number; maxPolls?: number }
    ): Promise<boolean> {
        if (!sessionId) return false;
        if (this.nativeBackend) return !(await this.nativeBackend.controls.active())[sessionId];
        const sseWaitMs = Math.max(0, options?.sseWaitMs ?? 2000);
        const pollEveryMs = Math.max(250, options?.pollEveryMs ?? 2000);
        const maxPolls = Math.max(1, options?.maxPolls ?? 3);

        if (this.sessionIdleReceivedBySession.has(sessionId)) {
            this.logUiDebug(`EXT: idle.gate.hit | sessionId=${sessionId} | source=sse-cached`);
            return true;
        }

        if (sseWaitMs > 0) {
            this.logUiDebug(`EXT: idle.gate.wait | sessionId=${sessionId} | stage=sse | waitMs=${sseWaitMs}`);
            await this.delay(sseWaitMs);
            if (this.sessionIdleReceivedBySession.has(sessionId)) {
                this.logUiDebug(`EXT: idle.gate.hit | sessionId=${sessionId} | source=sse-wait`);
                return true;
            }
        }

        for (let attempt = 1; attempt <= maxPolls; attempt++) {
            if (attempt > 1) {
                await this.delay(pollEveryMs);
            }
            try {
                const statusMap = await this.requestJson<Record<string, { type?: string }>>('GET', '/session/status');
                const status = statusMap?.[sessionId];
                const statusType = typeof status?.type === 'string' ? status.type : '';
                this.logUiDebug(`EXT: idle.gate.poll | sessionId=${sessionId} | attempt=${attempt}/${maxPolls} | status=${statusType || 'unknown'}`);
                if (statusType === 'idle') {
                    this.sessionIdleReceivedBySession.add(sessionId);
                    this.logUiDebug(`EXT: idle.gate.hit | sessionId=${sessionId} | source=poll`);
                    return true;
                }
            } catch (error) {
                this.logUiDebug(`EXT: idle.gate.poll.fail | sessionId=${sessionId} | attempt=${attempt}/${maxPolls} | err=${String(error)}`);
            }
        }

        this.logUiDebug(`EXT: idle.gate.timeout | sessionId=${sessionId} | sseWaitMs=${sseWaitMs} | pollEveryMs=${pollEveryMs} | maxPolls=${maxPolls}`);
        return false;
    }

    private clearFinalizeSessionState(sessionId: string, reason: 'turn-start' | 'turn-finish'): void {
        this.clearPendingMainFinalGate(sessionId, `clear:${reason}`);
        this.turnFinalAtBySession.delete(sessionId);
        this.turnFinalMsgIdBySession.delete(sessionId);
        this.finalizingMsgIdBySession.delete(sessionId);
        this.turnFinalResolvedBySession.delete(sessionId);
        this.turnFinalSourceBySession.delete(sessionId);
        this.turnSseTextAtBySession.delete(sessionId);
        this.turnSettleAttemptsBySession.delete(sessionId);
        this.turnSettleLastLenBySession.delete(sessionId);
        this.turnSettleStableCountBySession.delete(sessionId);
        this.turnSettleLastFingerprintBySession.delete(sessionId);
        this.turnSettleNoDeltaCountBySession.delete(sessionId);
        this.lockedFinalSettleAttemptsBySession.delete(sessionId);
        this.rescueResumeAtBySession.delete(sessionId);
        this.expectedMainAgentBySession.delete(sessionId);
        this.sessionIdleReceivedBySession.delete(sessionId);
        this.turnRecoveryModeBySession.delete(sessionId);
        this.turnResyncEpochBySession.delete(sessionId);
        this.authoritativeIdleResyncBySession.delete(sessionId);
        this.lastProgressAtBySession.delete(sessionId);
        this.lastProgressKeyBySession.delete(sessionId);
        this.noProgressEpochsBySession.delete(sessionId);
        this.noProgressSinceBySession.delete(sessionId);
        this.autoResumeCountBySession.delete(sessionId);
        this.stallWarnedBySession.delete(sessionId);
        this.awaitingAutoResumeUserAnchorBySession.delete(sessionId);
        this.stopNonFinalResyncLoop(sessionId, `clear:${reason}`);

        const finalTimer = this.turnFinalQuietTimersBySession.get(sessionId);
        if (finalTimer) {
            clearTimeout(finalTimer);
            this.turnFinalQuietTimersBySession.delete(sessionId);
        }
        const sseDrain = this.turnSseDrainTimerBySession.get(sessionId);
        if (sseDrain) {
            clearTimeout(sseDrain);
            this.turnSseDrainTimerBySession.delete(sessionId);
        }
        const watchdogDelay = this.watchdogDrainDelayTimerBySession.get(sessionId);
        if (watchdogDelay) {
            clearTimeout(watchdogDelay);
            this.watchdogDrainDelayTimerBySession.delete(sessionId);
        }
        this.falsePositiveResetCountBySession.delete(sessionId);
        this.turnFinalWaitersBySession.delete(sessionId);
        this.stopRescueWatchdog(sessionId, reason);

        this.pendingQuestionCallIdsBySession.delete(sessionId);
        this.pendingPermissionIdsBySession.delete(sessionId);
        this.toolStatusBySession.delete(sessionId);
    }

    private isDelayedMainFinalMode(sessionId: string | undefined): boolean {
        if (!sessionId) return false;
        const mode = this.expectedMainAgentBySession.get(sessionId);
        return this.isDelayedMainFinalModeValue(mode);
    }

    private isDelayedMainFinalModeValue(mode: string | undefined): boolean {
        const normalized = (mode || '').toLowerCase();
        if (!normalized) return false;
        return normalized.includes('sisyphus') || normalized.includes('hephaestus') || normalized.includes('atlas') || normalized.includes('build');
    }

    private ensurePostFinalWatchState(sessionId: string, finishedMode?: string): void {
        if (!sessionId) return;
        const ownerMsgId = this.turnFinalMsgIdBySession.get(sessionId)
            || this.finalizingMsgIdBySession.get(sessionId)
            || this.currentTurnAssistantMsgIdBySession.get(sessionId)
            || this.turnStateBySession.get(sessionId)?.assistantMsgId;
        const existing = this.postFinalWatchStateBySession.get(sessionId);
        if (existing) {
            if (!existing.turnKey) {
                existing.turnKey = this.getTurnKeyForSession(sessionId) || sessionId;
            }
            if (ownerMsgId && existing.ownerMsgId !== ownerMsgId) {
                existing.ownerMsgId = ownerMsgId;
                existing.lastAssistantMsgId = ownerMsgId;
            }
            this.postFinalWatchStateBySession.set(sessionId, existing);
            return;
        }
        if (!this.isDelayedMainFinalModeValue(finishedMode)) return;
        if (!ownerMsgId) return;
        this.postFinalWatchStateBySession.set(sessionId, {
            ownerMsgId,
            turnKey: this.getTurnKeyForSession(sessionId) || sessionId,
            changes: [],
            lastAssistantMsgId: ownerMsgId,
        });
    }

    private appendPostFinalWatchChanges(sessionId: string, turnKey: string, assistantMsgId: string | undefined, changeSpecs: FileChangeSpec[]): boolean {
        if (!sessionId || !changeSpecs.length) return false;
        const existing = this.postFinalWatchStateBySession.get(sessionId);
        if (!existing) return false;
        existing.turnKey = existing.turnKey || turnKey || sessionId;
        if (assistantMsgId) {
            existing.lastAssistantMsgId = assistantMsgId;
        }
        existing.changes.push(...changeSpecs);
        this.postFinalWatchStateBySession.set(sessionId, existing);
        void this.persistContinuationState(sessionId, existing.ownerMsgId, 'watching', existing.changes);
        this.logUiDebug(`EXT: post-final.watch.append | sessionId=${sessionId} | ownerMsgId=${existing.ownerMsgId} | added=${changeSpecs.length} | total=${existing.changes.length}`);
        return true;
    }

    private preserveFailedContinuationPendingChanges(sessionId: string): void {
        if (!sessionId) return;
        const existing = this.postFinalWatchStateBySession.get(sessionId);
        if (!existing) return;
        const pending = this.pendingTurnChangesBySession.get(sessionId);
        if (pending?.changes?.length) {
            existing.changes.push(...pending.changes);
        }
        existing.lastAssistantMsgId = existing.ownerMsgId;
        existing.turnKey = existing.turnKey || this.getTurnKeyForSession(sessionId) || sessionId;
        this.postFinalWatchStateBySession.set(sessionId, existing);
        void this.persistContinuationState(sessionId, existing.ownerMsgId, 'retry-ready', existing.changes);
        this.logUiDebug(`EXT: continuation.revive.fail.preserve | sessionId=${sessionId} | ownerMsgId=${existing.ownerMsgId} | preserved=${pending?.changes?.length || 0} | total=${existing.changes.length}`);
    }

    private persistContinuationState(
        sessionId: string,
        ownerMsgId: string | undefined,
        lifecycleState: 'idle' | 'watching' | 'retry-ready',
        changes: FileChangeSpec[] = []
    ): Promise<void> {
        if (!sessionId || !ownerMsgId || !this.gitUndoAvailable || !this.gitUndo) {
            return Promise.resolve();
        }
        const watchedFiles = normalizeTouchedFiles(this.workspaceRoot, changes.flatMap((change) => {
            if (change.type === 'rename') {
                return [change.oldPath, change.newPath];
            }
            if ('path' in change) {
                return [change.path];
            }
            return [];
        }));
        const previous = this.continuationPersistBySession.get(sessionId) || Promise.resolve();
        const next = previous
            .catch(() => undefined)
            .then(async () => {
                const repo = await this.gitUndo!['repoManager'].resolveRepo(sessionId);
                const map = await this.gitUndo!['mapStore'].loadSessionMap(sessionId, repo.repoId);
                const updated = this.gitUndo!['mapStore'].upsertContinuationState(map, {
                    ownerMsgId,
                    lifecycleState,
                    watchedFiles,
                });
                await this.gitUndo!['mapStore'].saveSessionMap(sessionId, updated);
            })
            .finally(() => {
                if (this.continuationPersistBySession.get(sessionId) === next) {
                    this.continuationPersistBySession.delete(sessionId);
                }
            });
        this.continuationPersistBySession.set(sessionId, next);
        return next;
    }

    private isOmoContinuationText(text: string): boolean {
        if (!text) return false;
        if (!text.includes('<!-- OMO_INTERNAL_INITIATOR -->')) return false;
        return text.includes('[SYSTEM DIRECTIVE: OH-MY-OPENCODE - BOULDER CONTINUATION]')
            || text.includes('[SYSTEM DIRECTIVE: OH-MY-OPENCODE - TODO CONTINUATION]');
    }

    private isStopContinuationPromptText(text: unknown): boolean {
        return typeof text === 'string'
            && (
                text.trim() === this.stopContinuationPrompt
                || (text.includes('<auto-slash-command>') && text.includes('/stop-continuation Command'))
                || (text.includes('<command-instruction>') && text.toLowerCase().includes('stop all continuation mechanisms'))
            );
    }

    private createContinuationChainId(sessionId: string): string {
        this.continuationChainSeq += 1;
        return `cont:${sessionId}:${Date.now()}:${this.continuationChainSeq}`;
    }

    private ensureSealedContinuationChain(sessionId: string, sealedAssistantMsgId: string): ContinuationChainRuntime {
        const existing = this.continuationChainsBySession.get(sessionId);
        if (existing && existing.state === 'bootstrap_buffering') {
            existing.state = 'continuation_active';
            existing.latestContinuationMeta = {
                continuationChainId: existing.continuationChainId,
                priorAssistantFinalMsgId: existing.priorAssistantFinalMsgId,
                continuationSequence: existing.continuationCount,
            };
            this.logUiDebug(`EXT: continuation.chain.activate | sessionId=${sessionId} | chainId=${existing.continuationChainId} | continuationMsgId=${sealedAssistantMsgId} | seq=${existing.continuationCount}`);
            return existing;
        }
        if (existing && existing.priorAssistantFinalMsgId === sealedAssistantMsgId) {
            existing.state = 'sealed';
            existing.sealedAt = Date.now();
            return existing;
        }
        const chain: ContinuationChainRuntime = {
            continuationChainId: this.createContinuationChainId(sessionId),
            priorAssistantFinalMsgId: sealedAssistantMsgId,
            sealedAt: Date.now(),
            state: 'sealed',
            continuationCount: 0,
            latestContinuationMeta: {
                continuationChainId: '',
                priorAssistantFinalMsgId: sealedAssistantMsgId,
                continuationSequence: 0,
            },
        };
        chain.latestContinuationMeta!.continuationChainId = chain.continuationChainId;
        this.continuationChainsBySession.set(sessionId, chain);
        this.logUiDebug(`EXT: continuation.chain.seed | sessionId=${sessionId} | chainId=${chain.continuationChainId} | priorAssistantFinalMsgId=${sealedAssistantMsgId} | max=${this.maxContinuationCountPerOriginalTurn} | bufferMs=${this.continuationBootstrapBufferWindowMs} | orphanTimeoutMs=${this.continuationOrphanCleanupTimeoutMs}`);
        return chain;
    }

    private invalidateContinuationChainForSubmittedPrompt(sessionId: string, trigger: string): void {
        const chain = this.continuationChainsBySession.get(sessionId);
        if (!chain) return;
        chain.state = 'invalidated';
        chain.invalidatedReason = 'submitted-prompt';
        chain.invalidatedAt = Date.now();
        this.logUiDebug(`EXT: continuation.revive.suppress | sessionId=${sessionId} | chainId=${chain.continuationChainId} | reason=submitted-prompt | note=${CONTINUATION_TURN_INVARIANTS.suppressionRule} | trigger=${trigger}`);
    }

    private shouldDropLateContinuationByExhaustedPolicy(sessionId: string): boolean {
        const chain = this.continuationChainsBySession.get(sessionId);
        if (!chain) return false;
        const exhausted = chain.continuationCount >= this.maxContinuationCountPerOriginalTurn;
        if (exhausted) {
            chain.state = 'exhausted';
            chain.invalidatedReason = 'max-continuations-exhausted';
            this.logUiDebug(`EXT: continuation.revive.drop | sessionId=${sessionId} | chainId=${chain.continuationChainId} | reason=exhausted | policy=${CONTINUATION_TURN_INVARIANTS.exhaustedPolicy} | max=${this.maxContinuationCountPerOriginalTurn}`);
        }
        return exhausted;
    }

    /**
     * Detects the background completion control signal `[ALL BACKGROUND TASKS COMPLETE]`.
     * Used as an invisible revive gate - must never appear in visible timeline content.
     */
    public isBackgroundCompletionSignal(text: unknown): boolean {
        if (typeof text !== 'string') return false;
        const normalized = text.trim();
        if (normalized === '[ALL BACKGROUND TASKS COMPLETE]') return true;
        return normalized.includes('[ALL BACKGROUND TASKS COMPLETE]')
            && normalized.includes('<system-reminder>');
    }

    /**
     * Transitions a sealed continuation chain to `revive_armed`.
     * Only transitions from `sealed` state - invalidated, exhausted, or
     * any other state is left unchanged.
     */
    public handleReviveGate(sessionId: string): boolean {
        if (!sessionId) return false;
        const chain = this.continuationChainsBySession.get(sessionId);
        if (!chain) return false;
        if (chain.state !== 'sealed') {
            this.logUiDebug(`EXT: continuation.revive.gate.skip | sessionId=${sessionId} | chainId=${chain.continuationChainId} | state=${chain.state} | reason=not-sealed`);
            return false;
        }
        chain.state = 'revive_armed';
        this.logUiDebug(`EXT: continuation.revive.gate | sessionId=${sessionId} | chainId=${chain.continuationChainId} | state=revive_armed`);
        return true;
    }

    /**
     * Bootstraps a new continuation turn by re-initializing turn state
     * WITHOUT invalidating the continuation chain. This re-enters the
     * normal assistant pipeline so that msg B gets explicit IDs via
     * recordAssistantMsgId / markTurnFinal / finishTurn.
     *
     * Transitions: `revive_armed` -> `bootstrap_buffering`
     *
     * Key differences from `startTurn`:
     * - Does NOT call `invalidateContinuationChainForSubmittedPrompt`
     * - Does NOT clear post-final watch state
     * - Increments `continuationCount` on the chain
     */
    public bootstrapContinuationTurn(sessionId: string): boolean {
        if (!sessionId) return false;
        const chain = this.continuationChainsBySession.get(sessionId);
        if (!chain || chain.state !== 'revive_armed') {
            this.logUiDebug(`EXT: continuation.bootstrap.skip | sessionId=${sessionId} | reason=not-revive-armed`);
            return false;
        }

        chain.state = 'bootstrap_buffering';
        chain.continuationCount += 1;

        const continuationUserKey = `cont:${sessionId}:${chain.continuationCount}:${Date.now()}`;

        this.changeListEmittedBySession.delete(sessionId);
        this.canceledActiveTurnBySession.set(sessionId, false);
        this.turnFinishedBySession.delete(sessionId);
        this.finishedMainAgentBySession.delete(sessionId);
        this.finishedTurnAtBySession.delete(sessionId);
        this.currentTurnUserMsgIdBySession.delete(sessionId);
        this.displayTurnUserMsgIdBySession.delete(sessionId);
        this.appendTurnStateBySession.delete(sessionId);
        this.hiddenControlUserMsgIdsBySession.delete(sessionId);
        this.hiddenControlAssistantMsgIdsBySession.delete(sessionId);
        this.currentTurnAssistantMsgIdBySession.delete(sessionId);
        this.pendingStopContinuationUserBySession.delete(sessionId);
        this.activeTurnOpIdBySession.delete(sessionId);
        this.pendingUserMsgIdBySession.delete(sessionId);
        this.pendingAssistantMsgIdBySession.delete(sessionId);

        this.clearFinalizeSessionState(sessionId, 'turn-start');

        const now = Date.now();
        this.turnProcessingPausedAtBySession.delete(sessionId);
        this.turnProcessingPausedMsBySession.delete(sessionId);
        this.currentTurnStartedAtBySession.set(sessionId, now);
        this.lastSseAtBySession.set(sessionId, now);
        this.lastProgressAtBySession.set(sessionId, now);
        this.lastProgressKeyBySession.delete(sessionId);
        this.noProgressEpochsBySession.set(sessionId, 0);
        this.noProgressSinceBySession.delete(sessionId);
        this.autoResumeCountBySession.set(sessionId, 0);
        this.stallWarnedBySession.delete(sessionId);
        this.turnRecoveryModeBySession.set(sessionId, 'sse');
        this.turnResyncEpochBySession.set(sessionId, 0);

        this.pendingTurnChangesBySession.delete(sessionId);
        this.turnStateBySession.set(sessionId, {
            pendingUserLocalKey: continuationUserKey,
            pendingAssistantTmpKey: undefined,
            assistantMsgId: undefined,
            exportInFlight: false,
            exportResolved: false,
            resolvedUserMsgId: undefined,
            lastResolvedAssistantMsgId: undefined,
            turnMessageIds: new Set()
        });
        this.turnWriteStateBySession.set(sessionId, { turnKey: continuationUserKey, hasWrites: false });

        this.scheduleSilenceResync(sessionId);

        this.logUiDebug(`EXT: continuation.bootstrap | sessionId=${sessionId} | chainId=${chain.continuationChainId} | continuationCount=${chain.continuationCount} | continuationUserKey=${continuationUserKey}`);
        return true;
    }

    /**
     * Handles a failed continuation revive attempt by resetting the chain
     * back to `sealed` state. This preserves the post-final watch state
     * under the original owner, allowing another revive attempt.
     */
    public handleFailedContinuationRevive(sessionId: string): void {
        if (!sessionId) return;
        const chain = this.continuationChainsBySession.get(sessionId);
        if (!chain) return;
        if (chain.state !== 'bootstrap_buffering' && chain.state !== 'revive_armed' && chain.state !== 'continuation_active' && chain.state !== 'orphaned') {
            this.logUiDebug(`EXT: continuation.revive.fail.skip | sessionId=${sessionId} | chainId=${chain.continuationChainId} | state=${chain.state} | reason=unexpected-state`);
            return;
        }

        this.preserveFailedContinuationPendingChanges(sessionId);
        chain.state = 'sealed';
        chain.sealedAt = Date.now();

        this.turnStateBySession.delete(sessionId);
        this.pendingTurnChangesBySession.delete(sessionId);
        this.turnWriteStateBySession.delete(sessionId);
        this.activeTurnOpIdBySession.delete(sessionId);
        this.canceledActiveTurnBySession.delete(sessionId);
        this.pendingUserMsgIdBySession.delete(sessionId);
        this.pendingAssistantMsgIdBySession.delete(sessionId);
        this.currentTurnUserMsgIdBySession.delete(sessionId);
        this.displayTurnUserMsgIdBySession.delete(sessionId);
        this.appendTurnStateBySession.delete(sessionId);
        this.hiddenControlUserMsgIdsBySession.delete(sessionId);
        this.hiddenControlAssistantMsgIdsBySession.delete(sessionId);
        this.pendingStopContinuationUserBySession.delete(sessionId);
        this.currentTurnAssistantMsgIdBySession.delete(sessionId);
        this.currentTurnStartedAtBySession.delete(sessionId);
        this.turnProcessingPausedAtBySession.delete(sessionId);
        this.turnProcessingPausedMsBySession.delete(sessionId);
        this.lastSseAtBySession.delete(sessionId);
        this.turnFinishedBySession.delete(sessionId);
        this.clearSilenceTimer(sessionId);
        this.clearFinalizeSessionState(sessionId, 'turn-finish');

        this.logUiDebug(`EXT: continuation.revive.fail | sessionId=${sessionId} | chainId=${chain.continuationChainId} | continuationCount=${chain.continuationCount} | state=sealed (retry-ready)`);
    }

    private async fetchTextFromUrl(url: string, redirectCount = 0): Promise<string> {
        return new Promise((resolve, reject) => {
            const request = https.get(url, {
                headers: {
                    'User-Agent': 'OpenCodeGUI/1.0',
                    Accept: 'text/html,application/xhtml+xml',
                    'Accept-Encoding': 'identity'
                }
            }, (response) => {
                const statusCode = response.statusCode || 0;
                const location = response.headers.location;

                if (statusCode >= 300 && statusCode < 400 && location) {
                    response.resume();
                    if (redirectCount >= 5) {
                        reject(new Error(`Too many redirects while fetching ${url}`));
                        return;
                    }
                    const redirectUrl = new URL(location, url).toString();
                    void this.fetchTextFromUrl(redirectUrl, redirectCount + 1).then(resolve, reject);
                    return;
                }

                if (statusCode < 200 || statusCode >= 300) {
                    const chunks: Buffer[] = [];
                    response.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
                    response.on('end', () => {
                        const body = Buffer.concat(chunks).toString('utf8');
                        reject(new Error(`Failed to fetch ${url}: ${statusCode} ${body.slice(0, 200)}`));
                    });
                    response.resume();
                    return;
                }

                const chunks: Buffer[] = [];
                response.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
                response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
            });

            request.setTimeout(8000, () => {
                request.destroy(new Error(`Timeout fetching ${url}`));
            });
            request.on('error', reject);
        });
    }

    private readStoredCopilotSpeedMultiplierCache(): CopilotSpeedMultiplierCache | undefined {
        const storageValue = this.storage?.get<CopilotSpeedMultiplierCache>(COPILOT_SPEED_MULTIPLIER_CACHE_KEY);
        if (!storageValue || typeof storageValue !== 'object') return undefined;
        const fetchedAt = Number(storageValue.fetchedAt);
        const multipliers = storageValue.multipliers;
        if (!Number.isFinite(fetchedAt) || !multipliers || typeof multipliers !== 'object') {
            return undefined;
        }
        return {
            fetchedAt,
            multipliers: Object.fromEntries(
                Object.entries(multipliers).filter(([, value]) => typeof value === 'string' && value.length > 0)
            )
        };
    }

    private async storeCopilotSpeedMultiplierCache(cache: CopilotSpeedMultiplierCache): Promise<void> {
        this.copilotSpeedMultiplierCache = cache;
        if (!this.storage) return;
        try {
            await this.storage.update(COPILOT_SPEED_MULTIPLIER_CACHE_KEY, cache);
        } catch (error) {
            this.logUiDebug(`EXT: copilot.speed.cache.store.fail | err=${String(error)}`);
        }
    }

    private async fetchCopilotSpeedMultipliers(): Promise<CopilotSpeedMultiplierCache> {
        const html = await this.fetchTextFromUrl(COPILOT_MODEL_MULTIPLIERS_DOC_URL);
        const parsed = parseCopilotMultiplierHtml(html);
        if (!parsed.size) {
            throw new Error('No copilot speed multipliers parsed from docs page.');
        }
        return {
            fetchedAt: Date.now(),
            multipliers: Object.fromEntries(parsed.entries())
        };
    }

    private async getCopilotSpeedMultiplierCache(): Promise<CopilotSpeedMultiplierCache> {
        const now = Date.now();
        const memoryCache = this.copilotSpeedMultiplierCache;
        const storedCache = this.readStoredCopilotSpeedMultiplierCache();
        const cache = [memoryCache, storedCache]
            .filter((entry): entry is CopilotSpeedMultiplierCache => Boolean(entry))
            .sort((a, b) => b.fetchedAt - a.fetchedAt)[0];

        if (cache) {
            this.copilotSpeedMultiplierCache = cache;
            if (now - cache.fetchedAt < COPILOT_SPEED_MULTIPLIER_CACHE_TTL_MS) {
                return cache;
            }

            void this.refreshCopilotSpeedMultiplierCache();
            return cache;
        }

        if (!this.copilotSpeedMultiplierRefreshInFlight) {
            void this.refreshCopilotSpeedMultiplierCache();
        }

        return this.copilotSpeedMultiplierRefreshInFlight || {
            fetchedAt: now,
            multipliers: Object.fromEntries(getLocalCopilotSpeedMultiplierMap().entries())
        };
    }

    private async refreshCopilotSpeedMultiplierCache(): Promise<CopilotSpeedMultiplierCache> {
        if (this.copilotSpeedMultiplierRefreshInFlight) {
            return this.copilotSpeedMultiplierRefreshInFlight;
        }

        this.copilotSpeedMultiplierRefreshInFlight = this.fetchCopilotSpeedMultipliers()
            .then(async (fresh) => {
                await this.storeCopilotSpeedMultiplierCache(fresh);
                return fresh;
            })
            .catch((error) => {
                this.logUiDebug(`EXT: copilot.speed.fetch.fail | err=${String(error)}`);
                return this.copilotSpeedMultiplierCache || {
                    fetchedAt: Date.now(),
                    multipliers: Object.fromEntries(getLocalCopilotSpeedMultiplierMap().entries())
                };
            })
            .finally(() => {
                this.copilotSpeedMultiplierRefreshInFlight = undefined;
            });

        return this.copilotSpeedMultiplierRefreshInFlight;
    }

    private isOpenCodeFreeModel(model: ModelInfo | undefined): boolean {
        if (!model) return false;
        const provider = String(model.providerId || '').toLowerCase();
        const fullId = String(model.fullId || '').toLowerCase();
        const name = String(model.name || '').toLowerCase();
        const id = String(model.id || '').toLowerCase();
        const isOpenCode = provider === 'opencode' || fullId.startsWith('opencode/');
        const hasFree = name.includes('free') || fullId.includes('free') || id.includes('free');
        return isOpenCode && hasFree;
    }

    private isCopilotFreeModel(model: ModelInfo | undefined): boolean {
        if (!model) return false;
        const speed = typeof model.speedMultiplier === 'string'
            ? model.speedMultiplier.trim().toLowerCase()
            : '';
        if (speed !== '0x') return false;
        return isCopilotProviderId(model.providerId, model.fullId);
    }

    private async pickStopContinuationFreeModel(): Promise<ModelInfo | null> {
        try {
            const models = await this.listModels();
            return this.pickFreeModel(models) ?? null;
        } catch (error) {
            this.logUiDebug(`EXT: continuation.stop.model.fail | err=${String(error)}`);
            return null;
        }
    }

    public pickFreeModel(models: ModelInfo[], preferredFullId?: string): ModelInfo | undefined {
        if (!Array.isArray(models) || !models.length) return undefined;
        if (preferredFullId) {
            const preferred = models.find((model) => model?.fullId === preferredFullId);
            if (preferred && (this.isOpenCodeFreeModel(preferred) || this.isCopilotFreeModel(preferred))) {
                return preferred;
            }
        }
        const opencodeFree = models.find((model) => this.isOpenCodeFreeModel(model));
        if (opencodeFree) return opencodeFree;
        const copilotFree = models.find((model) => this.isCopilotFreeModel(model));
        if (copilotFree) return copilotFree;
        return undefined;
    }

    private async sendStopContinuationPrompt(sessionId: string): Promise<boolean> {
        if (!sessionId) return false;
        try {
            const agentMode =
                this.finishedMainAgentBySession.get(sessionId)
                || this.expectedMainAgentBySession.get(sessionId)
                || 'plan';
            const payload: any = {
                parts: [{ type: 'text', text: this.stopContinuationPrompt }],
                agent: agentMode
            };
            const freeModel = await this.pickStopContinuationFreeModel();
            if (freeModel) {
                const modelRef = this.parseModelRef(freeModel.fullId);
                if (modelRef) {
                    payload.model = modelRef;
                }
            }
            await this.requestJson('POST', `/session/${sessionId}/prompt_async`, payload);
            this.pendingStopContinuationUserBySession.set(sessionId, Date.now());
            this.logUiDebug(
                `EXT: continuation.stop.sent | sessionId=${sessionId} | agent=${agentMode} | model=${payload.model ? (freeModel?.fullId || 'custom') : 'default'}`
            );
            return true;
        } catch (error) {
            this.logUiDebug(`EXT: continuation.stop.fail | sessionId=${sessionId} | err=${String(error)}`);
            return false;
        }
    }

    private clearPendingMainFinalGate(sessionId: string | undefined, reason: string): void {
        if (!sessionId) return;
        const timer = this.pendingMainFinalTimerBySession.get(sessionId);
        if (timer) {
            clearTimeout(timer);
            this.pendingMainFinalTimerBySession.delete(sessionId);
        }
        const pending = this.pendingMainFinalGateBySession.get(sessionId);
        if (pending) {
            this.pendingMainFinalGateBySession.delete(sessionId);
            this.logUiDebug(`EXT: turn.final.pending.clear | sessionId=${sessionId} | msgId=${pending.messageId} | reason=${reason}`);
        }
    }

    private emitAcceptedFinalMetaNow(
        sessionId: string,
        messageId: string,
        messageIndex: number,
        source: EventSource,
        parentId: string | undefined,
        completedAt: number | undefined,
        finish: string | undefined,
        lane: EventLane,
        reason: string
    ): void {
        const phase = lane === 'subagent' ? 'subagent-final-accepted' : 'turn-final-accepted';
        const shouldEmit = source === 'sse' && this.shouldEmitFinalMeta(sessionId, messageId, completedAt, finish, source);
        if (!shouldEmit) return;
        if (!this.consumePhaseOnce(sessionId, messageId, phase)) return;
        const out: ChatEvent[] = [];
        this.emitAssistantPhase(out, {
            sessionId,
            messageId,
            parentId,
            source,
            lane,
            phase: 'assistant_final_accepted',
            reason
        });
        out.push({
            type: 'assistantMessageMeta',
            sessionId,
            assistantMsgId: messageId,
            messageId,
            messageIndex,
            tmpKey: this.getPendingAssistantTmpKey(sessionId),
            source,
        });
        this.emitChatEvents(out);
    }

    private armPendingMainFinalGate(
        sessionId: string,
        payload: PendingMainFinalGate
    ): void {
        this.clearPendingMainFinalGate(sessionId, 'replace');
        this.pendingMainFinalGateBySession.set(sessionId, payload);
        this.logUiDebug(`EXT: turn.final.pending.start | sessionId=${sessionId} | msgId=${payload.messageId} | delayMs=${this.mainFinalDelayMs}`);
        const timer = setTimeout(() => {
            this.pendingMainFinalTimerBySession.delete(sessionId);
            const pending = this.pendingMainFinalGateBySession.get(sessionId);
            if (!pending || pending.messageId !== payload.messageId) return;
            this.pendingMainFinalGateBySession.delete(sessionId);
            if (!this.turnStateBySession.has(sessionId) || this.turnFinalResolvedBySession.has(sessionId)) {
                this.logUiDebug(`EXT: turn.final.pending.drop | sessionId=${sessionId} | msgId=${payload.messageId} | reason=state-closed`);
                return;
            }
            this.logUiDebug(`EXT: turn.final.pending.timeout-accept | sessionId=${sessionId} | msgId=${payload.messageId}`);
            this.markTurnFinal(sessionId, payload.messageId, payload.source);
            this.emitAcceptedFinalMetaNow(
                sessionId,
                payload.messageId,
                payload.messageIndex,
                payload.source,
                payload.parentId,
                payload.completedAt,
                payload.finish,
                'main',
                'turn-final-accepted-delayed'
            );
        }, this.mainFinalDelayMs);
        this.pendingMainFinalTimerBySession.set(sessionId, timer);
    }

    public startTurn(sessionId: string, pendingUserLocalKey: string): void {
        if (!sessionId) return;
        this.invalidateContinuationChainForSubmittedPrompt(sessionId, 'start-turn');
        this.changeListEmittedBySession.delete(sessionId);
        this.canceledActiveTurnBySession.set(sessionId, false);
        this.turnFinishedBySession.delete(sessionId);
        this.finishedMainAgentBySession.delete(sessionId);
        this.finishedTurnAtBySession.delete(sessionId);
        this.currentTurnUserMsgIdBySession.delete(sessionId);
        this.displayTurnUserMsgIdBySession.delete(sessionId);
        this.appendTurnStateBySession.delete(sessionId);
        this.hiddenControlUserMsgIdsBySession.delete(sessionId);
        this.hiddenControlAssistantMsgIdsBySession.delete(sessionId);
        this.currentTurnAssistantMsgIdBySession.delete(sessionId);
        this.clearFinalizeSessionState(sessionId, 'turn-start');
        const now = Date.now();
        this.turnProcessingPausedAtBySession.delete(sessionId);
        this.turnProcessingPausedMsBySession.delete(sessionId);
        this.currentTurnStartedAtBySession.set(sessionId, now);
        this.lastSseAtBySession.set(sessionId, now);
        this.lastProgressAtBySession.set(sessionId, now);
        this.lastProgressKeyBySession.delete(sessionId);
        this.noProgressEpochsBySession.set(sessionId, 0);
        this.noProgressSinceBySession.delete(sessionId);
        this.autoResumeCountBySession.set(sessionId, 0);
        this.stallWarnedBySession.delete(sessionId);
        this.turnRecoveryModeBySession.set(sessionId, 'sse');
        this.turnResyncEpochBySession.set(sessionId, 0);
        const pending = this.pendingTurnChangesBySession.get(sessionId);
        if (pending?.changes?.length) {
            // this.logUiDebug(`[DBG_TURN_START] session=${sessionId} pendingChanges=${pending.changes.length} cleared=true`);
            this.pendingTurnChangesBySession.delete(sessionId);
        }
        const existing = this.turnStateBySession.get(sessionId);
        this.turnStateBySession.set(sessionId, {
            pendingUserLocalKey,
            pendingAssistantTmpKey: undefined,
            assistantMsgId: undefined,
            exportInFlight: false,
            exportResolved: false,
            resolvedUserMsgId: undefined,
            lastResolvedAssistantMsgId: undefined,
            turnMessageIds: new Set()
        });
        this.turnWriteStateBySession.set(sessionId, { turnKey: pendingUserLocalKey, hasWrites: false });
        this.scheduleSilenceResync(sessionId);
        // this.logUiDebug(`[DBG_TURN_START] session=${sessionId} userLocal=${pendingUserLocalKey || 'null'}`);
    }

    public startTurnWithOp(sessionId: string, pendingUserLocalKey: string, opId?: string): void {
        if (!sessionId) return;
        this.startTurn(sessionId, pendingUserLocalKey);
        this.pendingUserMsgIdBySession.delete(sessionId);
        this.pendingAssistantMsgIdBySession.delete(sessionId);
        if (opId && typeof opId === 'string') {
            this.activeTurnOpIdBySession.set(sessionId, opId);
        }
    }

    public cancelTurn(sessionId: string, opId?: string): void {
        if (!sessionId) return;
        this.canceledActiveTurnBySession.set(sessionId, true);
        const appendState = this.appendTurnStateBySession.get(sessionId);
        if (appendState) appendState.activeSuccessor = undefined;
        if (opId && typeof opId === 'string') {
            this.activeTurnOpIdBySession.set(sessionId, opId);
        }
    }

    public markChangeListEmitted(sessionId: string, reason: string): boolean {
        if (!sessionId) return false;
        if (this.changeListEmittedBySession.get(sessionId)) {
            this.logUiDebug(`[LATE_DIFF] change-list already emitted | sessionId=${sessionId} skipping=true reason=${reason}`);
            return false;
        }
        this.changeListEmittedBySession.set(sessionId, true);
        this.logUiDebug(`[LATE_DIFF] change-list marked emitted | sessionId=${sessionId} reason=${reason}`);
        return true;
    }

    public wasChangeListEmitted(sessionId: string): boolean {
        if (!sessionId) return false;
        return this.changeListEmittedBySession.get(sessionId) === true;
    }

    public beginLateDiffGrace(sessionId: string): boolean {
        if (!sessionId) return false;
        if (this.lateDiffGraceBySession.has(sessionId)) {
            return true;
        }
        const expiresAt = Date.now() + this.lateDiffGraceMs;
        const timer = setTimeout(() => {
            this.lateDiffGraceBySession.delete(sessionId);
            this.logUiDebug(`[LATE_DIFF] grace expired | sessionId=${sessionId}`);
        }, this.lateDiffGraceMs);
        this.lateDiffGraceBySession.set(sessionId, { expiresAt, timer });
        this.logUiDebug(`[LATE_DIFF] finishTurn called | sessionId=${sessionId} gracePeriod=${this.lateDiffGraceMs}ms`);
        return true;
    }

    public isInLateDiffGrace(sessionId: string): boolean {
        if (!sessionId) return false;
        const entry = this.lateDiffGraceBySession.get(sessionId);
        if (!entry) return false;
        if (Date.now() <= entry.expiresAt) return true;
        if (entry.timer) {
            clearTimeout(entry.timer);
        }
        this.lateDiffGraceBySession.delete(sessionId);
        return false;
    }

    public wasTurnFinishedRecently(sessionId: string, windowMs: number): boolean {
        if (!sessionId || !Number.isFinite(windowMs) || windowMs <= 0) return false;
        const finishedAt = this.finishedTurnAtBySession.get(sessionId);
        if (!finishedAt) return false;
        return (Date.now() - finishedAt) <= windowMs;
    }

    public finishTurn(sessionId: string): void {
        if (!sessionId) return;

        const chain = this.continuationChainsBySession.get(sessionId);
        const isContinuationActive = chain && (chain.state === 'continuation_active' || chain.state === 'bootstrap_buffering' || chain.state === 'revive_armed');
        const hasAcceptedFinal = this.turnFinalMsgIdBySession.has(sessionId) || this.finalizingMsgIdBySession.has(sessionId);
        const isCanceled = this.canceledActiveTurnBySession.get(sessionId) === true;

        if (isContinuationActive && (!hasAcceptedFinal || isCanceled)) {
            this.handleFailedContinuationRevive(sessionId);
            return;
        }

        this.turnFinishedBySession.add(sessionId);
        const finishedMode = this.expectedMainAgentBySession.get(sessionId);
        if (finishedMode) {
            this.finishedMainAgentBySession.set(sessionId, finishedMode);
            this.finishedTurnAtBySession.set(sessionId, Date.now());
        } else {
            this.finishedMainAgentBySession.delete(sessionId);
            this.finishedTurnAtBySession.delete(sessionId);
        }
        const avgFinalAcceptLatencyMs = this.task1Metrics.finalAcceptCount > 0
            ? Math.round(this.task1Metrics.finalAcceptLatencyTotalMs / this.task1Metrics.finalAcceptCount)
            : 0;
        const parentMismatchRate = this.task1Metrics.parentMismatchChecks > 0
            ? (this.task1Metrics.parentMismatchCount / this.task1Metrics.parentMismatchChecks)
            : 0;
        const falseDoneRate = this.task1Metrics.finalAcceptCount > 0
            ? (this.task1Metrics.falseDoneEvents / this.task1Metrics.finalAcceptCount)
            : 0;
        const resyncRecoveryRate = this.task1Metrics.resyncRecoveryAttempts > 0
            ? (this.task1Metrics.resyncRecoverySuccess / this.task1Metrics.resyncRecoveryAttempts)
            : 0;
        this.logUiDebug(
            `EXT: metrics.task1 | sessionId=${sessionId} | final_accept_latency_ms=${avgFinalAcceptLatencyMs} | false_done_rate=${falseDoneRate.toFixed(4)} | parent_mismatch_rate=${parentMismatchRate.toFixed(4)} | resync_recovery_rate=${resyncRecoveryRate.toFixed(4)}`
        );
        this.ensurePostFinalWatchState(sessionId, finishedMode);
        const postFinal = this.postFinalWatchStateBySession.get(sessionId);
        if (postFinal) {
            void this.persistContinuationState(sessionId, postFinal.ownerMsgId, 'watching', postFinal.changes);
        }
        this.beginLateDiffGrace(sessionId);
        const appendState = this.appendTurnStateBySession.get(sessionId);
        if (appendState?.activeSuccessor?.mode === 'same-turn-handoff') appendState.activeSuccessor = undefined;
        this.turnStateBySession.delete(sessionId);
        this.pendingTurnChangesBySession.delete(sessionId);
        this.turnWriteStateBySession.delete(sessionId);
        this.activeTurnOpIdBySession.delete(sessionId);
        this.canceledActiveTurnBySession.delete(sessionId);
        this.pendingUserMsgIdBySession.delete(sessionId);
        this.pendingAssistantMsgIdBySession.delete(sessionId);
        this.currentTurnUserMsgIdBySession.delete(sessionId);
        this.displayTurnUserMsgIdBySession.delete(sessionId);
        if (this.appendTurnStateBySession.has(sessionId)) {
            this.logUiDebug(`[EXT][APPEND_RETAIN] preserved sessionId=${sessionId} reason=finishTurn`);
        }
        this.hiddenControlUserMsgIdsBySession.delete(sessionId);
        this.hiddenControlAssistantMsgIdsBySession.delete(sessionId);
        this.pendingStopContinuationUserBySession.delete(sessionId);
        this.currentTurnAssistantMsgIdBySession.delete(sessionId);
        this.currentTurnStartedAtBySession.delete(sessionId);
        this.turnProcessingPausedAtBySession.delete(sessionId);
        this.turnProcessingPausedMsBySession.delete(sessionId);
        this.lastSseAtBySession.delete(sessionId);
        this.clearSilenceTimer(sessionId);
        this.clearFinalizeSessionState(sessionId, 'turn-finish');
        // this.logUiDebug(`[DBG_TURN_END] session=${sessionId}`);
    }

    private getTurnKeyForSession(sessionId: string): string | undefined {
        const state = this.turnStateBySession.get(sessionId);
        return state?.pendingUserLocalKey || sessionId;
    }

    private markTurnHasWrites(sessionId: string, reason?: string): void {
        if (!sessionId) return;
        const turnKey = this.getTurnKeyForSession(sessionId);
        if (!turnKey) return;
        const existing = this.turnWriteStateBySession.get(sessionId);
        if (!existing || existing.turnKey !== turnKey) {
            this.turnWriteStateBySession.set(sessionId, { turnKey, hasWrites: true });
        } else if (!existing.hasWrites) {
            existing.hasWrites = true;
        }
        if (reason) {
            this.logUiDebug(`EXT: turn.write | sessionId=${sessionId} | turnKey=${turnKey} | reason=${reason}`);
        }
    }

    public hasActiveTurnWrites(sessionId: string): boolean {
        if (!sessionId) return false;
        const turnKey = this.getTurnKeyForSession(sessionId);
        if (!turnKey) return false;
        const state = this.turnWriteStateBySession.get(sessionId);
        if (!state || state.turnKey !== turnKey) return false;
        return state.hasWrites === true;
    }

    public hasPendingTurnChanges(sessionId: string): boolean {
        if (!sessionId) return false;
        const pending = this.pendingTurnChangesBySession.get(sessionId);
        if (pending?.changes?.length) return true;
        const postFinal = this.postFinalWatchStateBySession.get(sessionId);
        return Boolean(postFinal?.changes?.length);
    }

    public getPostFinalWatchOverlay(sessionId: string): { ownerMsgId?: string; files: string[]; statsByPath: Record<string, { additions: number | null; deletions: number | null }> } {
        if (!sessionId) {
            return { files: [], statsByPath: {} };
        }
        const postFinal = this.postFinalWatchStateBySession.get(sessionId);
        if (!postFinal?.changes?.length) {
            return { ownerMsgId: postFinal?.ownerMsgId, files: [], statsByPath: {} };
        }
        const rawPaths: string[] = [];
        for (const change of this.mergeChangeSpecs(postFinal.changes)) {
            if (change.type === 'rename') {
                rawPaths.push(change.oldPath, change.newPath);
            } else if ('path' in change) {
                rawPaths.push(change.path);
            }
        }
        const files = normalizeTouchedFiles(this.workspaceRoot, rawPaths);
        const statsByPath = files.reduce<Record<string, { additions: number | null; deletions: number | null }>>((acc, filePath) => {
            acc[filePath] = acc[filePath] || { additions: null, deletions: null };
            return acc;
        }, {});
        return {
            ownerMsgId: postFinal.ownerMsgId,
            files,
            statsByPath
        };
    }

    public isInPostFinalWatchWindow(sessionId: string): boolean {
        if (!sessionId) return false;
        if (this.turnStateBySession.has(sessionId)) return false;
        return this.postFinalWatchStateBySession.has(sessionId);
    }

    /**
     * Get all related session IDs for grouped diff gating.
     * Returns the session ID plus any mapped subagents (if parent) or the parent (if subagent).
     * Used to check if any session in the group has active writes or pending changes.
     * @param sessionId - The session ID to query (can be parent or subagent)
     * @returns Array of related session IDs [sessionId, ...subagentIds] or [sessionId, parentId]
     */
    public getRelatedSessionIds(sessionId: string): string[] {
        if (!sessionId) return [];
        
        // Check if this is a subagent session - if so, include parent
        const parentId = this.subagentToParentSessionMap.get(sessionId);
        if (parentId) {
            return [sessionId, parentId];
        }
        
        // Check if this is a parent session - if so, include all subagents
        const subagentIds: string[] = [];
        for (const [subagentId, mappedParentId] of this.subagentToParentSessionMap.entries()) {
            if (mappedParentId === sessionId) {
                subagentIds.push(subagentId);
            }
        }
        
        if (subagentIds.length > 0) {
            return [sessionId, ...subagentIds];
        }
        
        // No associations - return just this session
        return [sessionId];
    }

    /**
     * Check if session OR any related session (parent/subagent) has active turn writes.
     * Used for grouped diff gating to allow diffs when any session in the group is active.
     * @param sessionId - The session ID to check (can be parent or subagent)
     * @returns true if any related session has active turn writes
     */
    public hasGroupedActiveTurnWrites(sessionId: string): boolean {
        const relatedIds = this.getRelatedSessionIds(sessionId);
        this.logUiDebug(`[DIFF_GATE] hasGroupedActiveTurnWrites | sessionId=${sessionId} relatedCount=${relatedIds.length} relatedIds=[${relatedIds.join(',')}]`);
        for (const id of relatedIds) {
            const hasWrites = this.hasActiveTurnWrites(id);
            this.logUiDebug(`[DIFF_GATE] check session | sessionId=${id} hasActiveTurnWrites=${hasWrites}`);
            if (hasWrites) {
                this.logUiDebug(`[DIFF_GATE] decision | sessionId=${sessionId} action=allow reason=grouped-active-turn-writes contributingSession=${id}`);
                return true;
            }
        }
        this.logUiDebug(`[DIFF_GATE] decision | sessionId=${sessionId} action=deny reason=no-grouped-active-turn-writes`);
        return false;
    }

    /**
     * Check if session OR any related session (parent/subagent) has pending turn changes.
     * Used for grouped diff gating to allow diffs when any session in the group has pending changes.
     * @param sessionId - The session ID to check (can be parent or subagent)
     * @returns true if any related session has pending turn changes
     */
    public hasGroupedPendingTurnChanges(sessionId: string): boolean {
        const relatedIds = this.getRelatedSessionIds(sessionId);
        this.logUiDebug(`[DIFF_GATE] hasGroupedPendingTurnChanges | sessionId=${sessionId} relatedCount=${relatedIds.length} relatedIds=[${relatedIds.join(',')}]`);
        for (const id of relatedIds) {
            const hasPending = this.hasPendingTurnChanges(id);
            this.logUiDebug(`[DIFF_GATE] check session | sessionId=${id} hasPendingTurnChanges=${hasPending}`);
            if (hasPending) {
                this.logUiDebug(`[DIFF_GATE] decision | sessionId=${sessionId} action=allow reason=grouped-pending-turn-changes contributingSession=${id}`);
                return true;
            }
        }
        this.logUiDebug(`[DIFF_GATE] decision | sessionId=${sessionId} action=deny reason=no-grouped-pending-turn-changes`);
        return false;
    }

    private getGroupedSseFreshness(sessionId: string): number | undefined {
        if (!sessionId) return undefined;
        if (!this.groupedResyncActivityEnabled) {
            return this.lastSseAtBySession.get(sessionId);
        }
        if (this.subagentToParentSessionMap.has(sessionId)) {
            return this.lastSseAtBySession.get(sessionId);
        }
        const relatedIds = this.getRelatedSessionIds(sessionId);
        let maxSseAt: number | undefined;
        for (const id of relatedIds) {
            const sseAt = this.lastSseAtBySession.get(id);
            if (typeof sseAt !== 'number') continue;
            maxSseAt = maxSseAt === undefined ? sseAt : Math.max(maxSseAt, sseAt);
        }
        return maxSseAt;
    }

    private getGroupedProgressFreshness(sessionId: string): number | undefined {
        if (!sessionId) return undefined;
        if (!this.groupedResyncActivityEnabled) {
            return this.lastProgressAtBySession.get(sessionId);
        }
        if (this.subagentToParentSessionMap.has(sessionId)) {
            return this.lastProgressAtBySession.get(sessionId);
        }
        const relatedIds = this.getRelatedSessionIds(sessionId);
        let maxProgressAt: number | undefined;
        for (const id of relatedIds) {
            const progressAt = this.lastProgressAtBySession.get(id);
            if (typeof progressAt !== 'number') continue;
            maxProgressAt = maxProgressAt === undefined ? progressAt : Math.max(maxProgressAt, progressAt);
        }
        return maxProgressAt;
    }

    /**
     * Register a subagent session as a child of a parent session for grouped diff gating.
     * This allows diff events from the subagent to pass gating checks when the parent has active writes.
     * @param subagentSessionId - The subagent session ID
     * @param parentSessionId - The parent session ID
     */
    public registerSubagentSession(subagentSessionId: string, parentSessionId: string): void {
        if (!subagentSessionId || !parentSessionId) {
            this.logUiDebug(`[EXT][SUBAGENT_ROUTE_DROP] phase=register reason=missing-parent parentSessionId=${parentSessionId || 'null'} agentSessionId=${subagentSessionId || 'null'} displayTarget=parent`);
            return;
        }
        const existingParent = this.subagentToParentSessionMap.get(subagentSessionId);
        if (existingParent && existingParent !== parentSessionId) {
            this.logUiDebug(`[EXT][SUBAGENT_ROUTE_DROP] phase=register reason=parent-conflict parentSessionId=${parentSessionId} existingParentSessionId=${existingParent} agentSessionId=${subagentSessionId} displayTarget=parent`);
            return;
        }
        this.subagentToParentSessionMap.set(subagentSessionId, parentSessionId);
        if (!this.stablePulseRootSessionBySubagent.has(subagentSessionId)) {
            this.stablePulseRootSessionBySubagent.set(subagentSessionId, parentSessionId);
        } else {
            const stableParent = this.stablePulseRootSessionBySubagent.get(subagentSessionId);
            if (stableParent !== parentSessionId) {
                this.logUiDebug(`[EXT][SUBAGENT_ROUTE] phase=register parentSessionId=${parentSessionId} stableParentSessionId=${stableParent || 'null'} agentSessionId=${subagentSessionId} displayTarget=parent reason=stable-pulse-root-preserved`);
            }
        }
        this.logUiDebug(`[EXT][SUBAGENT_ROUTE] phase=register parentSessionId=${parentSessionId} agentSessionId=${subagentSessionId} displayTarget=parent reason=mapped`);
        this.logUiDebug(`EXT: session.group.register | subagent=${subagentSessionId} | parent=${parentSessionId}`);
    }

    public getParentSessionForSubagent(subagentSessionId: string | undefined): string | undefined {
        if (!subagentSessionId) return undefined;
        return this.subagentToParentSessionMap.get(subagentSessionId) || this.stablePulseRootSessionBySubagent.get(subagentSessionId);
    }

    /**
     * Clear the parent association for a subagent session.
     * @param subagentSessionId - The subagent session ID to unlink
     */
    public clearSubagentSession(subagentSessionId: string): void {
        if (!subagentSessionId) return;
        const hadParent = this.subagentToParentSessionMap.delete(subagentSessionId);
        const hadStablePulseRoot = this.stablePulseRootSessionBySubagent.delete(subagentSessionId);
        if (hadParent || hadStablePulseRoot) {
            this.logUiDebug(`[EXT][SUBAGENT_ROUTE] phase=clear scope=parent-scoped parentSessionId=null agentSessionId=${subagentSessionId} displayTarget=parent reason=clear-subagent-map stablePulseRootCleared=${hadStablePulseRoot}`);
            this.logUiDebug(`EXT: session.group.clear | subagent=${subagentSessionId}`);
        }
    }

    /**
     * Clear all subagent associations for a parent session.
     * Useful when a parent session is being cleaned up or reset.
     * @param parentSessionId - The parent session ID
     */
    public clearSubagentsForParent(parentSessionId: string): void {
        if (!parentSessionId) return;
        const subagentIds: string[] = [];
        const stablePulseRootIds: string[] = [];
        for (const [subagentId, mappedParentId] of this.subagentToParentSessionMap.entries()) {
            if (mappedParentId === parentSessionId) {
                subagentIds.push(subagentId);
            }
        }
        for (const [subagentId, stableParentId] of this.stablePulseRootSessionBySubagent.entries()) {
            if (stableParentId === parentSessionId) {
                stablePulseRootIds.push(subagentId);
            }
        }
        for (const subagentId of subagentIds) {
            this.subagentToParentSessionMap.delete(subagentId);
        }
        for (const subagentId of stablePulseRootIds) {
            this.stablePulseRootSessionBySubagent.delete(subagentId);
        }
        if (subagentIds.length > 0 || stablePulseRootIds.length > 0) {
            const clearedAgentIds = Array.from(new Set([...subagentIds, ...stablePulseRootIds]));
            this.logUiDebug(`[EXT][SUBAGENT_ROUTE] phase=clear-parent scope=parent-scoped parentSessionId=${parentSessionId} agentSessionId=${clearedAgentIds.join(',')} displayTarget=parent reason=clear-parent-map subagentMappings=${subagentIds.length} stablePulseRoots=${stablePulseRootIds.length}`);
            this.logUiDebug(`EXT: session.group.clear-parent | parent=${parentSessionId} | cleared=${clearedAgentIds.length}`);
        }
    }

    private shouldQueueTurnChanges(sessionId: string | undefined, source: EventSource, messageId?: string): boolean {
        if (!sessionId) return false;
        if (!this.gitUndoAvailable || !this.isSessionUndoEnabled(sessionId)) return false;
        if (source !== 'resync') return true;
        const state = this.turnStateBySession.get(sessionId);
        if (!state) return false;
        const turnIds = state.turnMessageIds;
        if (messageId && turnIds && turnIds.size > 0 && !turnIds.has(messageId)) return false;
        return true;
    }

    private isBashCommandReadOnly(command: string | undefined): boolean {
        const raw = typeof command === 'string' ? command.trim() : '';
        if (!raw) return true;
        const lower = raw.toLowerCase();
        if (/[<>]/.test(lower) || /\btee\b/.test(lower)) return false;
        const segments = lower.split(/&&|\|\||;|\|/).map((seg) => seg.trim()).filter(Boolean);
        if (!segments.length) return true;
        return segments.every((segment) => this.isReadOnlyCommandSegment(segment));
    }

    private isReadOnlyCommandSegment(segment: string): boolean {
        const trimmed = segment.replace(/^\s*\(/, '').replace(/\)\s*$/, '').trim();
        if (!trimmed) return true;
        const parts = trimmed.split(/\s+/);
        const cmd = parts[0];
        if (!cmd) return true;
        if (cmd === 'git') {
            const sub = parts[1] || '';
            const readOnlyGit = new Set(['status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'describe']);
            return readOnlyGit.has(sub);
        }
        const readOnlyCommands = new Set([
            'ls',
            'dir',
            'cat',
            'type',
            'find',
            'rg',
            'grep',
            'pwd',
            'whoami'
        ]);
        return readOnlyCommands.has(cmd);
    }

    public getPendingTurnMessageIds(sessionId: string): { userMsgId?: string; assistantMsgId?: string } {
        return {
            userMsgId: this.pendingUserMsgIdBySession.get(sessionId),
            assistantMsgId: this.pendingAssistantMsgIdBySession.get(sessionId)
        };
    }

    public recordAssistantMsgId(sessionId: string, assistantMsgId: string): void {
        if (!sessionId || !assistantMsgId) return;
        const existing = this.turnStateBySession.get(sessionId);
        if (existing) {
            existing.assistantMsgId = assistantMsgId;
            existing.assistantMessageIds = existing.assistantMessageIds || new Set<string>();
            existing.assistantMessageIds.add(assistantMsgId);
            return;
        }
        this.turnStateBySession.set(sessionId, {
            pendingUserLocalKey: undefined,
            pendingAssistantTmpKey: undefined,
            assistantMsgId,
            exportInFlight: false,
            exportResolved: false,
            resolvedUserMsgId: undefined,
            lastResolvedAssistantMsgId: undefined,
            turnMessageIds: new Set(),
            assistantMessageIds: new Set([assistantMsgId])
        });
    }

    public getCurrentTurnAssistantMessageIds(sessionId: string | undefined): string[] {
        if (!sessionId) return [];
        const state = this.turnStateBySession.get(sessionId);
        const ids = new Set<string>(state?.assistantMessageIds || []);
        const candidates = [
            state?.assistantMsgId,
            state?.lastResolvedAssistantMsgId,
            this.currentTurnAssistantMsgIdBySession.get(sessionId),
            this.pendingAssistantMsgIdBySession.get(sessionId),
            this.finalizingMsgIdBySession.get(sessionId),
            this.turnFinalMsgIdBySession.get(sessionId),
        ];
        for (const candidate of candidates) {
            if (typeof candidate === 'string' && candidate.startsWith('msg_')) ids.add(candidate);
        }
        return Array.from(ids);
    }

    public getCurrentTurnMessageIds(sessionId: string | undefined): {
        userMessageIds: string[];
        assistantMessageIds: string[];
    } {
        if (!sessionId) return { userMessageIds: [], assistantMessageIds: [] };
        const state = this.turnStateBySession.get(sessionId);
        const append = this.appendTurnStateBySession.get(sessionId);
        const userIds = new Set<string>();
        const addUser = (value: string | undefined) => {
            if (typeof value === 'string' && value.startsWith('msg_')) userIds.add(value);
        };
        addUser(append?.rootUserMsgId);
        for (const appendUserId of append?.appendUserMsgIds || []) addUser(appendUserId);
        addUser(this.displayTurnUserMsgIdBySession.get(sessionId));
        addUser(this.currentTurnUserMsgIdBySession.get(sessionId));
        addUser(this.pendingUserMsgIdBySession.get(sessionId));
        addUser(state?.resolvedUserMsgId);
        return {
            userMessageIds: Array.from(userIds),
            assistantMessageIds: this.getCurrentTurnAssistantMessageIds(sessionId),
        };
    }

    private trackTurnMessageId(sessionId: string, messageId: string): void {
        if (!sessionId || !messageId || !messageId.startsWith('msg_')) return;
        const state = this.turnStateBySession.get(sessionId);
        if (!state) return;
        if (!state.turnMessageIds) {
            state.turnMessageIds = new Set();
        }
        state.turnMessageIds.add(messageId);
    }

    public setCurrentTurnUserMsgId(sessionId: string, userMsgId: string, reason = 'unknown'): void {
        if (!sessionId || !userMsgId || !userMsgId.startsWith('msg_')) return;
        const existing = this.currentTurnUserMsgIdBySession.get(sessionId);
        if (existing && existing === userMsgId) return;
        const startedAt = this.currentTurnStartedAtBySession.get(sessionId);
        const now = Date.now();
        const isOverrideReason = reason === 'synthetic-override' || reason === 'resync-stale-override' || reason === 'user-ack';
        if (isOverrideReason && existing && existing !== userMsgId) {
            if (reason === 'synthetic-override') {
                const pendingParent = this.pendingUserMsgIdBySession.get(sessionId);
                const inWindow = typeof startedAt !== 'number' || (now - startedAt) <= this.turnAnchorOverrideWindowMs;
                if (!inWindow || (pendingParent && pendingParent !== userMsgId)) {
                    this.logUiDebug(`EXT: turn.anchor.user.skip | sessionId=${sessionId} | userMsgId=${userMsgId} | reason=${reason} | guard=window-or-pending-parent`);
                    return;
                }
            }
            if (reason === 'resync-stale-override') {
                const inWindow = typeof startedAt !== 'number' || (now - startedAt) <= this.turnAnchorOverrideWindowMs;
                if (!inWindow) {
                    this.logUiDebug(`EXT: turn.anchor.user.skip | sessionId=${sessionId} | userMsgId=${userMsgId} | reason=${reason} | guard=window`);
                    return;
                }
            }
        }
        this.currentTurnUserMsgIdBySession.set(sessionId, userMsgId);
        if (!this.currentTurnStartedAtBySession.has(sessionId)) {
            this.turnProcessingPausedAtBySession.delete(sessionId);
            this.turnProcessingPausedMsBySession.delete(sessionId);
            this.currentTurnStartedAtBySession.set(sessionId, now);
        }
        this.logUiDebug(`EXT: turn.anchor.user | sessionId=${sessionId} | userMsgId=${userMsgId} | reason=${reason}`);
    }

    private setDisplayTurnUserMsgId(sessionId: string, userMsgId: string, reason = 'unknown'): void {
        if (!sessionId || !userMsgId || !userMsgId.startsWith('msg_')) return;
        const existing = this.displayTurnUserMsgIdBySession.get(sessionId);
        if (existing && existing === userMsgId) return;
        this.displayTurnUserMsgIdBySession.set(sessionId, userMsgId);
        this.logUiDebug(`EXT: turn.anchor.user.display | sessionId=${sessionId} | userMsgId=${userMsgId} | reason=${reason}`);
    }

    private hasDisplayTurnUserMsgId(sessionId: string): boolean {
        return this.displayTurnUserMsgIdBySession.has(sessionId);
    }

    public getAppendRootUserMsgId(sessionId: string | undefined): string | undefined {
        if (!sessionId) return undefined;
        return this.appendTurnStateBySession.get(sessionId)?.rootUserMsgId
            || this.displayTurnUserMsgIdBySession.get(sessionId);
    }

    public getLatestAppendUserMsgId(sessionId: string | undefined): string | undefined {
        if (!sessionId) return undefined;
        const state = this.appendTurnStateBySession.get(sessionId);
        if (!state?.appendUserMsgIds?.size) return undefined;
        return Array.from(state.appendUserMsgIds).pop();
    }

    public getCurrentTurnUserMsgId(sessionId: string | undefined): string | undefined {
        if (!sessionId) return undefined;
        return this.currentTurnUserMsgIdBySession.get(sessionId)
            || this.displayTurnUserMsgIdBySession.get(sessionId);
    }

    public getCurrentTurnStartedAt(sessionId: string | undefined): number | undefined {
        if (!sessionId) return undefined;
        const startedAt = this.currentTurnStartedAtBySession.get(sessionId);
        return typeof startedAt === 'number' && Number.isFinite(startedAt) && startedAt > 0
            ? startedAt
            : undefined;
    }

    public getCurrentTurnCompletedAt(sessionId: string | undefined): number | undefined {
        if (!sessionId) return undefined;
        const completedAt = this.turnFinalAtBySession.get(sessionId);
        return typeof completedAt === 'number' && Number.isFinite(completedAt) && completedAt > 0
            ? completedAt
            : undefined;
    }

    public getCurrentTurnProcessingPausedAt(sessionId: string | undefined): number | undefined {
        if (!sessionId) return undefined;
        const pausedAt = this.turnProcessingPausedAtBySession.get(sessionId);
        return typeof pausedAt === 'number' && Number.isFinite(pausedAt) && pausedAt > 0
            ? pausedAt
            : undefined;
    }

    public getCurrentTurnProcessingPausedMs(sessionId: string | undefined): number {
        if (!sessionId) return 0;
        const pausedMs = this.turnProcessingPausedMsBySession.get(sessionId);
        return typeof pausedMs === 'number' && Number.isFinite(pausedMs) && pausedMs >= 0
            ? pausedMs
            : 0;
    }

    private getAppendRootCandidates(sessionId: string): Set<string> {
        const candidates = new Set<string>();
        const appendState = this.appendTurnStateBySession.get(sessionId);
        const add = (value: string | undefined) => {
            if (typeof value === 'string' && value) candidates.add(value);
        };
        add(appendState?.rootUserMsgId);
        add(this.currentTurnUserMsgIdBySession.get(sessionId));
        add(this.displayTurnUserMsgIdBySession.get(sessionId));
        add(this.turnStateBySession.get(sessionId)?.pendingUserLocalKey);
        return candidates;
    }

    private appendRootMatchesCandidate(sessionId: string, requestedRootUserMsgId: string, candidates: Set<string>): boolean {
        if (candidates.has(requestedRootUserMsgId)) return true;
        if (!requestedRootUserMsgId.startsWith('msg_')) return false;

        const turnState = this.turnStateBySession.get(sessionId);
        const pendingUserLocalKey = turnState?.pendingUserLocalKey;
        if (!pendingUserLocalKey || !pendingUserLocalKey.startsWith('local-')) return false;
        if (!candidates.has(pendingUserLocalKey)) return false;

        return turnState?.resolvedUserMsgId === requestedRootUserMsgId
            || this.messageIdsAreSessionAliases(sessionId, pendingUserLocalKey, requestedRootUserMsgId);
    }

    private messageIdsAreSessionAliases(sessionId: string, leftId: string, rightId: string): boolean {
        const aliasMap = this.messageIdAliasBySession.get(sessionId);
        if (!aliasMap) return false;
        return aliasMap.get(leftId) === rightId || aliasMap.get(rightId) === leftId;
    }

    private hasCurrentTurnFinalMarker(sessionId: string): boolean {
        if (this.turnFinalResolvedBySession.has(sessionId)) return true;
        const currentAssistantMsgId = this.currentTurnAssistantMsgIdBySession.get(sessionId)
            || this.turnStateBySession.get(sessionId)?.assistantMsgId;
        const lockedFinalMsgId = this.finalizingMsgIdBySession.get(sessionId);
        const finalMsgId = this.turnFinalMsgIdBySession.get(sessionId);
        if (lockedFinalMsgId) {
            return !currentAssistantMsgId || lockedFinalMsgId === currentAssistantMsgId;
        }
        if (finalMsgId) {
            return !currentAssistantMsgId || finalMsgId === currentAssistantMsgId;
        }
        return this.turnFinalAtBySession.has(sessionId);
    }

    private logCanAppendDeny(sessionId: string | undefined, rootUserMsgId: string | undefined, sub: 'missing-session' | 'no-turn-state' | 'root-not-in-candidates' | 'final-marker-set' | 'canceled' | 'missing-display-root' | 'unknown'): void {
        const id = sessionId || '';
        const rootCandidates = id ? Array.from(this.getAppendRootCandidates(id)) : [];
        const compactCandidates = rootCandidates.slice(0, 6).join(',');
        const turnState = id ? this.turnStateBySession.get(id) : undefined;
        const appendState = id ? this.appendTurnStateBySession.get(id) : undefined;
        const currentAssistantMsgId = id ? this.currentTurnAssistantMsgIdBySession.get(id) : undefined;
        const turnStateAssistantMsgId = turnState?.assistantMsgId;
        const finalMsgId = id ? this.turnFinalMsgIdBySession.get(id) : undefined;
        const finalizingMsgId = id ? this.finalizingMsgIdBySession.get(id) : undefined;
        const canceled = id ? this.canceledActiveTurnBySession.get(id) === true : false;
        this.logUiDebug(`[EXT][CAN_APPEND] result=deny sub=${sub} sessionId=${sessionId || 'null'} rootUserMsgId=${rootUserMsgId || 'null'} rootCandidatesCount=${rootCandidates.length} rootCandidates=[${compactCandidates}] hasTurnState=${!!turnState} hasDisplayRoot=${id ? this.displayTurnUserMsgIdBySession.has(id) : false} hasCurrentRoot=${id && rootUserMsgId ? rootCandidates.includes(rootUserMsgId) : false} hasAppendState=${!!appendState} hasFinalAt=${id ? this.turnFinalAtBySession.has(id) : false} hasFinalResolved=${id ? this.turnFinalResolvedBySession.has(id) : false} hasFinalMsgId=${!!finalMsgId} hasFinalizingMsgId=${!!finalizingMsgId} canceled=${canceled} currentAssistantMsgId=${currentAssistantMsgId || 'null'} turnStateAssistantMsgId=${turnStateAssistantMsgId || 'null'} finalMsgId=${finalMsgId || 'null'} finalizingMsgId=${finalizingMsgId || 'null'}`);
    }

    public canAppendToCurrentTurn(sessionId: string | undefined, rootUserMsgId?: string): boolean {
        if (!sessionId) {
            this.logCanAppendDeny(sessionId, rootUserMsgId, 'missing-session');
            return false;
        }
        if (!this.turnStateBySession.has(sessionId)) {
            this.logCanAppendDeny(sessionId, rootUserMsgId, 'no-turn-state');
            return false;
        }
        const rootCandidates = this.getAppendRootCandidates(sessionId);
        if (rootUserMsgId) {
            if (!this.appendRootMatchesCandidate(sessionId, rootUserMsgId, rootCandidates)) {
                this.logCanAppendDeny(sessionId, rootUserMsgId, 'root-not-in-candidates');
                return false;
            }
        } else if (!this.displayTurnUserMsgIdBySession.has(sessionId)) {
            this.logCanAppendDeny(sessionId, rootUserMsgId, 'missing-display-root');
            return false;
        }
        if (this.hasCurrentTurnFinalMarker(sessionId)) {
            this.logCanAppendDeny(sessionId, rootUserMsgId, 'final-marker-set');
            return false;
        }
        if (this.canceledActiveTurnBySession.get(sessionId) === true) {
            this.logCanAppendDeny(sessionId, rootUserMsgId, 'canceled');
            return false;
        }
        return true;
    }

    public canAppendToCurrentTurnRoot(sessionId: string | undefined, rootUserMsgId: string | undefined): boolean {
        if (!rootUserMsgId) return false;
        return this.canAppendToCurrentTurn(sessionId, rootUserMsgId);
    }

    public beginAppendPrompt(sessionId: string, clientMessageId: string, text: string, rootUserMsgIdFromIngress?: string): BeginAppendPromptResult | null {
        const rootUserMsgId = rootUserMsgIdFromIngress || this.getAppendRootUserMsgId(sessionId);
        if (!this.canAppendToCurrentTurn(sessionId, rootUserMsgId)) return null;
        if (!rootUserMsgId) return null;
        const state = this.appendTurnStateBySession.get(sessionId) || {
            rootUserMsgId,
            pending: [],
            appendUserMsgIds: new Set<string>(),
            emittedAppendUserMsgIds: new Set<string>()
        };
        if (state.rootUserMsgId && state.rootUserMsgId !== rootUserMsgId) {
            this.logUiDebug(`[EXT][APPEND_RETAIN] root-update sessionId=${sessionId} previousRootUserMsgId=${state.rootUserMsgId} rootUserMsgId=${rootUserMsgId}`);
        }
        state.rootUserMsgId = rootUserMsgId;
        state.pending.push({ clientMessageId, text });
        this.appendTurnStateBySession.set(sessionId, state);
        this.logUiDebug(`EXT: append.begin | sessionId=${sessionId} | rootUserMsgId=${rootUserMsgId} | clientMessageId=${clientMessageId}`);
        return { sessionId, rootUserMsgId, clientMessageId };
    }

    public failAppendPrompt(sessionId: string, clientMessageId: string): boolean {
        const state = this.appendTurnStateBySession.get(sessionId);
        if (!state) return false;
        const before = state.pending.length;
        state.pending = state.pending.filter((item) => item.clientMessageId !== clientMessageId);
        const changed = state.pending.length !== before;
        if (!state.pending.length && !state.appendUserMsgIds.size) {
            this.appendTurnStateBySession.delete(sessionId);
        }
        return changed;
    }

    private bindAppendUserMessage(sessionId: string | undefined, userMsgId: string | undefined): AppendPendingPrompt | undefined {
        if (!sessionId || !userMsgId || !userMsgId.startsWith('msg_')) return undefined;
        const state = this.appendTurnStateBySession.get(sessionId);
        if (!state || state.rootUserMsgId === userMsgId) return undefined;
        const existing = state.pending.find((item) => item.serverMsgId === userMsgId);
        if (existing) return existing;
        const next = state.pending.find((item) => !item.serverMsgId);
        if (!next) return undefined;
        next.serverMsgId = userMsgId;
        state.appendUserMsgIds.add(userMsgId);
        this.logUiDebug(`EXT: append.ack | sessionId=${sessionId} | rootUserMsgId=${state.rootUserMsgId} | appendUserMsgId=${userMsgId} | clientMessageId=${next.clientMessageId}`);
        return next;
    }

    private getAppendPromptForUserMessage(sessionId: string | undefined, userMsgId: string | undefined): AppendPendingPrompt | undefined {
        if (!sessionId || !userMsgId) return undefined;
        const state = this.appendTurnStateBySession.get(sessionId);
        if (!state?.appendUserMsgIds.has(userMsgId)) return undefined;
        return state.pending.find((item) => item.serverMsgId === userMsgId);
    }

    private shouldEmitAppendUserMessage(sessionId: string | undefined, userMsgId: string | undefined): boolean {
        if (!sessionId || !userMsgId) return false;
        const state = this.appendTurnStateBySession.get(sessionId);
        if (!state || !state.appendUserMsgIds.has(userMsgId)) return false;
        if (state.emittedAppendUserMsgIds.has(userMsgId)) return false;
        state.emittedAppendUserMsgIds.add(userMsgId);
        return true;
    }

    private rememberHiddenControlUserMsgId(sessionId: string, userMsgId: string): void {
        if (!sessionId || !userMsgId || !userMsgId.startsWith('msg_')) return;
        const set = this.hiddenControlUserMsgIdsBySession.get(sessionId) || new Set<string>();
        set.add(userMsgId);
        if (set.size > 50) {
            const first = set.values().next();
            if (!first.done) set.delete(first.value);
        }
        this.hiddenControlUserMsgIdsBySession.set(sessionId, set);
    }

    private isHiddenControlUserMsgId(sessionId: string | undefined, userMsgId: string | undefined): boolean {
        if (!sessionId || !userMsgId) return false;
        return this.hiddenControlUserMsgIdsBySession.get(sessionId)?.has(userMsgId) === true;
    }

    private rememberHiddenControlAssistantMsgId(sessionId: string, assistantMsgId: string): void {
        if (!sessionId || !assistantMsgId || !assistantMsgId.startsWith('msg_')) return;
        const set = this.hiddenControlAssistantMsgIdsBySession.get(sessionId) || new Set<string>();
        set.add(assistantMsgId);
        if (set.size > 50) {
            const first = set.values().next();
            if (!first.done) set.delete(first.value);
        }
        this.hiddenControlAssistantMsgIdsBySession.set(sessionId, set);
    }

    private isHiddenControlAssistantMsgId(sessionId: string | undefined, assistantMsgId: string | undefined): boolean {
        if (!sessionId || !assistantMsgId) return false;
        return this.hiddenControlAssistantMsgIdsBySession.get(sessionId)?.has(assistantMsgId) === true;
    }

    private shouldSuppressHiddenControlAssistant(sessionId: string | undefined, parentUserMsgId: string | undefined): boolean {
        if (!sessionId || !parentUserMsgId) return false;
        if (!this.isHiddenControlUserMsgId(sessionId, parentUserMsgId)) return false;
        if (this.turnStateBySession.has(sessionId)) return false;
        if (!this.turnFinalAtBySession.has(sessionId)) return false;
        return true;
    }

    private shouldSuppressStopContinuationAssistant(sessionId: string | undefined): boolean {
        if (!sessionId) return false;
        if (this.turnStateBySession.has(sessionId)) return false;
        if (!this.turnFinalAtBySession.has(sessionId)) return false;
        const sentAt = this.pendingStopContinuationUserBySession.get(sessionId) || 0;
        if (!sentAt) return false;
        return (Date.now() - sentAt) <= 15000;
    }

    private shouldSuppressPendingStopControlUser(sessionId: string | undefined): boolean {
        if (!sessionId) return false;
        if (this.turnStateBySession.has(sessionId)) return false;
        if (!this.turnFinalAtBySession.has(sessionId)) return false;
        const sentAt = this.pendingStopContinuationUserBySession.get(sessionId) || 0;
        if (!sentAt) return false;
        return (Date.now() - sentAt) <= 15000;
    }

    /**
     * Public helper for SidebarProvider: checks if the current turn for a session
     * is a synthetic/hidden-control turn whose streaming UI events should be suppressed.
     * Returns true if the turn's parent user message is a hidden-control user msg
     * (shouldSuppressHiddenControlAssistant) OR a stop-continuation window applies
     * (shouldSuppressStopContinuationAssistant).
     * Callers should tag assistantMessageMeta events with isSyntheticTurn: true
     * when this returns true, so the webview can skip display.
     */
    public isCurrentTurnSyntheticForSession(sessionId: string | undefined): boolean {
        if (!sessionId) return false;
        const chain = this.continuationChainsBySession.get(sessionId);
        if (chain && (chain.state === 'revive_armed' || chain.state === 'bootstrap_buffering' || chain.state === 'continuation_active')) {
            return false;
        }
        const currentUserMsgId = this.currentTurnUserMsgIdBySession.get(sessionId);
        if (currentUserMsgId && this.shouldSuppressHiddenControlAssistant(sessionId, currentUserMsgId)) {
            return true;
        }
        if (this.shouldSuppressStopContinuationAssistant(sessionId)) {
            return true;
        }
        return false;
    }

    public setCurrentTurnAssistantMsgId(sessionId: string, assistantMsgId: string, reason = 'unknown'): void {
        if (!sessionId || !assistantMsgId || !assistantMsgId.startsWith('msg_')) return;
        const existing = this.currentTurnAssistantMsgIdBySession.get(sessionId);
        if (existing && existing === assistantMsgId) return;
        this.currentTurnAssistantMsgIdBySession.set(sessionId, assistantMsgId);
        this.logUiDebug(`EXT: turn.anchor.assistant | sessionId=${sessionId} | assistantMsgId=${assistantMsgId} | reason=${reason}`);
    }

    public recordAppendFollowupToolCallsBoundary(sessionId: string | undefined, assistantMsgId: string | undefined, lane: EventLane): void {
        if (!sessionId || !assistantMsgId || lane !== 'main') return;
        const state = this.turnStateBySession.get(sessionId);
        const activeSuccessor = this.appendTurnStateBySession.get(sessionId)?.activeSuccessor;
        if (
            state
            && activeSuccessor?.assistantMsgId === assistantMsgId
            && state.appendFollowupHandoff?.phase === 'followup-active'
            && state.appendFollowupHandoff.followupAssistantMsgId === assistantMsgId
        ) {
            state.appendFollowupHandoff.followupFinishedWithToolCalls = true;
            return;
        }
        if (!state || state.assistantMsgId !== assistantMsgId || activeSuccessor) return;
        if (state.appendFollowupHandoff?.phase === 'tool-calls-complete' && state.appendFollowupHandoff.predecessorAssistantMsgId === assistantMsgId) return;
        state.appendFollowupHandoff = { phase: 'tool-calls-complete', predecessorAssistantMsgId: assistantMsgId };
    }

    public clearAppendFollowupBoundaryForRenewedContent(sessionId: string | undefined, assistantMsgId: string | undefined): void {
        const state = sessionId ? this.turnStateBySession.get(sessionId) : undefined;
        if (state?.appendFollowupHandoff?.phase === 'tool-calls-complete' && state.appendFollowupHandoff.predecessorAssistantMsgId === assistantMsgId) state.appendFollowupHandoff = undefined;
    }

    public tryBindAppendFollowup(sessionId: string | undefined, assistantMsgId: string | undefined, parentId: string | undefined, lane: EventLane): { status: 'new' | 'existing' | 'blocked' | 'conflict'; identity?: AppendFollowupIdentity } {
        if (!sessionId || !assistantMsgId || !parentId || lane !== 'main') return { status: 'blocked' };
        const append = this.appendTurnStateBySession.get(sessionId);
        const state = this.turnStateBySession.get(sessionId);
        const active = append?.activeSuccessor;
        if (active) return active.assistantMsgId === assistantMsgId && active.appendUserMsgId === parentId ? { status: 'existing', identity: { ...active } } : { status: 'conflict' };
        const marker = state?.appendFollowupHandoff;
        if (!append?.appendUserMsgIds.has(parentId) || !state || marker?.phase !== 'tool-calls-complete' || marker.predecessorAssistantMsgId !== state.assistantMsgId || this.turnFinishedBySession.has(sessionId) || this.turnFinalMsgIdBySession.has(sessionId) || this.finalizingMsgIdBySession.has(sessionId)) return { status: 'blocked' };
        const identity: AppendFollowupIdentity = { kind: 'append-followup', mode: 'same-turn-handoff', sessionId, appendUserMsgId: parentId, predecessorAssistantMsgId: marker.predecessorAssistantMsgId, assistantMsgId, generation: (append.nextSuccessorGeneration || 0) + 1 };
        append.nextSuccessorGeneration = identity.generation;
        append.activeSuccessor = identity;
        state.assistantMsgId = assistantMsgId;
        state.pendingAssistantTmpKey = undefined;
        state.turnMessageIds = state.turnMessageIds || new Set<string>();
        state.turnMessageIds.add(marker.predecessorAssistantMsgId);
        state.turnMessageIds.add(assistantMsgId);
        state.appendFollowupHandoff = { phase: 'followup-active', predecessorAssistantMsgId: marker.predecessorAssistantMsgId, appendUserMsgId: parentId, followupAssistantMsgId: assistantMsgId, generation: identity.generation };
        this.currentTurnAssistantMsgIdBySession.set(sessionId, assistantMsgId);
        this.pendingAssistantMsgIdBySession.set(sessionId, assistantMsgId);
        this.currentTurnUserMsgIdBySession.set(sessionId, parentId);
        this.pendingUserMsgIdBySession.set(sessionId, parentId);
        return { status: 'new', identity: { ...identity } };
    }

    public tryAdvanceAppendFollowup(
        sessionId: string | undefined,
        assistantMsgId: string | undefined,
        parentId: string | undefined,
        lane: EventLane
    ): { status: 'new' | 'existing' | 'blocked' | 'conflict'; identity?: AppendFollowupIdentity } {
        if (!sessionId || !assistantMsgId || lane !== 'main') return { status: 'blocked' };
        const append = this.appendTurnStateBySession.get(sessionId);
        const state = this.turnStateBySession.get(sessionId);
        const active = append?.activeSuccessor;
        if (!append || !state || !active) return { status: 'blocked' };
        if (active.assistantMsgId === assistantMsgId) {
            if (parentId && parentId !== active.appendUserMsgId) {
                if (!append.appendUserMsgIds.has(parentId)) return { status: 'conflict' };
                active.appendUserMsgId = parentId;
                if (
                    state.appendFollowupHandoff?.phase === 'followup-active'
                    && state.appendFollowupHandoff.followupAssistantMsgId === assistantMsgId
                ) {
                    state.appendFollowupHandoff.appendUserMsgId = parentId;
                }
                this.currentTurnUserMsgIdBySession.set(sessionId, parentId);
                this.pendingUserMsgIdBySession.set(sessionId, parentId);
                this.logUiDebug(
                    `EXT: append.followup.reparent | sessionId=${sessionId} | assistantMsgId=${assistantMsgId} | appendUserMsgId=${parentId} | generation=${active.generation}`
                );
            }
            return { status: 'existing', identity: { ...active } };
        }
        const handoff = state.appendFollowupHandoff;
        if (
            (parentId && parentId !== active.appendUserMsgId)
            || handoff?.phase !== 'followup-active'
            || handoff.followupAssistantMsgId !== active.assistantMsgId
            || handoff.followupFinishedWithToolCalls !== true
            || this.turnFinishedBySession.has(sessionId)
            || this.turnFinalMsgIdBySession.has(sessionId)
            || this.finalizingMsgIdBySession.has(sessionId)
        ) {
            return { status: 'conflict' };
        }

        const identity: AppendFollowupIdentity = {
            kind: 'append-followup',
            mode: 'same-turn-handoff',
            sessionId,
            appendUserMsgId: active.appendUserMsgId,
            predecessorAssistantMsgId: active.assistantMsgId,
            assistantMsgId,
            generation: (append.nextSuccessorGeneration || active.generation) + 1
        };
        append.nextSuccessorGeneration = identity.generation;
        append.activeSuccessor = identity;
        state.assistantMsgId = assistantMsgId;
        state.pendingAssistantTmpKey = undefined;
        state.turnMessageIds = state.turnMessageIds || new Set<string>();
        state.turnMessageIds.add(active.assistantMsgId);
        state.turnMessageIds.add(assistantMsgId);
        state.appendFollowupHandoff = {
            phase: 'followup-active',
            predecessorAssistantMsgId: active.assistantMsgId,
            appendUserMsgId: active.appendUserMsgId,
            followupAssistantMsgId: assistantMsgId,
            generation: identity.generation
        };
        this.currentTurnAssistantMsgIdBySession.set(sessionId, assistantMsgId);
        this.pendingAssistantMsgIdBySession.set(sessionId, assistantMsgId);
        this.currentTurnUserMsgIdBySession.set(sessionId, active.appendUserMsgId);
        this.pendingUserMsgIdBySession.set(sessionId, active.appendUserMsgId);
        this.logUiDebug(
            `EXT: append.followup.advance | sessionId=${sessionId} | from=${active.assistantMsgId} | to=${assistantMsgId} | generation=${identity.generation}`
        );
        return { status: 'new', identity: { ...identity } };
    }

    public getActiveAppendFollowup(sessionId: string | undefined): AppendFollowupIdentity | undefined {
        const identity = sessionId ? this.appendTurnStateBySession.get(sessionId)?.activeSuccessor : undefined;
        return identity ? { ...identity } : undefined;
    }

    private hasSeenFinalForAssistant(sessionId: string, assistantMsgId: string): boolean {
        const seen = this.finalMetaSeenKeysBySession.get(sessionId) || new Set<string>();
        const needle = `|${assistantMsgId}|`;
        for (const key of seen) {
            if (key.includes(needle)) return true;
        }
        return false;
    }

    private isTurnMissingFinal(sessionId: string): boolean {
        const userMsgId = this.getAppendRootUserMsgId(sessionId)
            || this.currentTurnUserMsgIdBySession.get(sessionId);
        if (!userMsgId) return false;
        const assistantMsgId = this.currentTurnAssistantMsgIdBySession.get(sessionId);
        if (!assistantMsgId) return true;
        return !this.hasSeenFinalForAssistant(sessionId, assistantMsgId);
    }

    private hasAcceptedFinalAssistantForSession(sessionId: string | undefined): boolean {
        if (!sessionId) return false;
        const candidates = [
            this.turnFinalMsgIdBySession.get(sessionId),
            this.finalizingMsgIdBySession.get(sessionId),
            this.currentTurnAssistantMsgIdBySession.get(sessionId),
            this.turnStateBySession.get(sessionId)?.assistantMsgId
        ].filter((id): id is string => typeof id === 'string' && id.startsWith('msg_'));
        for (const messageId of candidates) {
            if (this.assistantPhaseByMessageId.get(messageId) === 'assistant_final_accepted') {
                return true;
            }
        }
        return false;
    }

    private scheduleSilenceResync(sessionId: string): void {
        // Disabled: non-final silence-window resync trigger.
        // Keep non-final recovery on 10s rescue timer only.
        return;
    }

    private scheduleTurnFinalQuiet(sessionId: string): void {
        const existing = this.turnFinalQuietTimersBySession.get(sessionId);
        if (existing) {
            clearTimeout(existing);
        }
        const timer = setTimeout(() => {
            this.turnFinalQuietTimersBySession.delete(sessionId);
            const lastTextAt = this.turnSseTextAtBySession.get(sessionId) || 0;
            const idleFor = Date.now() - lastTextAt;
            if (lastTextAt > 0 && idleFor < this.sseDrainQuietMs) {
                this.scheduleSseDrainConfirm(sessionId);
                return;
            }
            this.scheduleSseDrainConfirm(sessionId);
        }, this.finalQuietWindowMs);
        this.turnFinalQuietTimersBySession.set(sessionId, timer);
    }

    private markTurnFinal(sessionId: string, assistantMsgId?: string, source: EventSource = 'sse'): void {
        if (!sessionId) return;
        if (!this.turnStateBySession.has(sessionId)) return;
        if (this.turnFinalResolvedBySession.has(sessionId)) return;
        const lockedMsgId = this.finalizingMsgIdBySession.get(sessionId);
        if (lockedMsgId && assistantMsgId && assistantMsgId === lockedMsgId) {
            this.logUiDebug(`EXT: turn.final.skip | sessionId=${sessionId} | msgId=${assistantMsgId} | reason=duplicate-final | source=${source}`);
            return;
        }
        if (!lockedMsgId && assistantMsgId) {
            this.finalizingMsgIdBySession.set(sessionId, assistantMsgId);
            this.lockedFinalSettleAttemptsBySession.set(sessionId, 0);
            this.logUiDebug(`EXT: finalizing.lock | sessionId=${sessionId} | msgId=${assistantMsgId}`);
        }
        const targetMsgId = this.finalizingMsgIdBySession.get(sessionId) || assistantMsgId;
        if (lockedMsgId && assistantMsgId && assistantMsgId !== lockedMsgId) {
            this.logUiDebug(`EXT: finalizing.ignore | sessionId=${sessionId} | msgId=${assistantMsgId} | reason=not-locked`);
        }
        const prevMsgId = this.turnFinalMsgIdBySession.get(sessionId);
        this.turnFinalAtBySession.set(sessionId, Date.now());
        if (targetMsgId) {
            this.turnFinalMsgIdBySession.set(sessionId, targetMsgId);
            if (!this.subagentToParentSessionMap.has(sessionId)) {
                this.ensureSealedContinuationChain(sessionId, targetMsgId);
            } else {
                this.logUiDebug(`EXT: continuation.chain.seed.skip | sessionId=${sessionId} | msgId=${targetMsgId} | reason=subagent-session`);
            }
        }
        this.turnFinalSourceBySession.set(sessionId, source);
        if (!prevMsgId || (targetMsgId && targetMsgId !== prevMsgId)) {
            this.turnSettleAttemptsBySession.set(sessionId, 0);
            this.turnSettleLastLenBySession.delete(sessionId);
            this.turnSettleStableCountBySession.set(sessionId, 0);
            this.turnSettleLastFingerprintBySession.delete(sessionId);
            this.turnSettleNoDeltaCountBySession.set(sessionId, 0);
        }
        this.scheduleTurnFinalQuiet(sessionId);
    }

    public handleSessionIdleFinal(sessionId: string): void {
        if (!sessionId || !this.turnStateBySession.has(sessionId)) return;
        const assistantMsgId = this.getTurnAssistantMsgId(sessionId);
        const state = this.turnStateBySession.get(sessionId);
        if (!assistantMsgId && state) {
            void this.checkCompactionOnlyStop(sessionId, state);
        }
        const activeSuccessor = this.appendTurnStateBySession.get(sessionId)?.activeSuccessor;
        const handoff = state?.appendFollowupHandoff;
        const deferToolCallsSuccessor = Boolean(
            assistantMsgId
            && activeSuccessor?.assistantMsgId === assistantMsgId
            && handoff?.phase === 'followup-active'
            && handoff.followupAssistantMsgId === assistantMsgId
            && handoff.followupFinishedWithToolCalls === true
            && !this.hasSeenFinalForAssistant(sessionId, assistantMsgId)
        );
        if (!deferToolCallsSuccessor) {
            this.logUiDebug(`EXT: session.idle.final | sessionId=${sessionId} | msgId=${assistantMsgId || 'null'}`);
            this.markTurnFinal(sessionId, assistantMsgId, 'session-idle');
            return;
        }

        this.logUiDebug(
            `EXT: session.idle.final.defer | sessionId=${sessionId} | msgId=${assistantMsgId} | reason=append-successor-tool-calls`
        );
        this.authoritativeIdleResyncBySession.add(sessionId);
        void this.resyncForChatResolve(sessionId, 'session-idle-append-tool-calls')
            .finally(() => {
                this.authoritativeIdleResyncBySession.delete(sessionId);
                if (!this.turnFinalResolvedBySession.has(sessionId) && !this.turnFinalAtBySession.has(sessionId)) {
                    this.startRescueTimer(sessionId);
                }
            });
    }

    private async checkCompactionOnlyStop(sessionId: string, state: TurnState): Promise<void> {
        const userId = this.currentTurnUserMsgIdBySession.get(sessionId);
        if (!userId || state.compactionCheckPending || this.subagentToParentSessionMap.has(sessionId)) return;
        const isCurrent = () => this.turnStateBySession.get(sessionId) === state
            && this.currentTurnUserMsgIdBySession.get(sessionId) === userId
            && !this.canceledActiveTurnBySession.get(sessionId)
            && !this.turnFinalResolvedBySession.has(sessionId)
            && !this.getTurnAssistantMsgId(sessionId);
        if (!isCurrent()) return;
        state.compactionCheckPending = true;
        try {
            const messages = await this.requestJson<unknown>('GET', `/session/${sessionId}/message?limit=200`);
            const error = findCompactionOnlyStop(messages, userId);
            if (!error || !isCurrent()) return;
            const statuses = await this.requestJson<Record<string, { type?: string }>>('GET', '/session/status');
            if (!statuses || typeof statuses !== 'object' || Array.isArray(statuses)) return;
            // OpenCode omits idle sessions from its status map. An explicit busy/retry status blocks closure.
            if (statuses[sessionId] && statuses[sessionId].type !== 'idle') return;
            const confirmed = await this.requestJson<unknown>('GET', `/session/${sessionId}/message?limit=200`);
            if (!isCurrent() || findCompactionOnlyStop(confirmed, userId) !== error) return;
            state.terminalError = error;
            this.logUiDebug(`EXT: turn.compaction-only.stop | sessionId=${sessionId} | userMsgId=${userId}`);
            this.resolveTurnFinal(sessionId, 'session-error');
        } catch {
            this.logUiDebug(`EXT: turn.compaction-only.unverified | sessionId=${sessionId}`);
        } finally {
            state.compactionCheckPending = false;
        }
    }

    private waitForTurnCompletionFinal(sessionId: string): Promise<EventSource> {
        return new Promise((resolve) => {
            if (!sessionId) {
                resolve('sse');
                return;
            }
            if (this.turnFinalResolvedBySession.has(sessionId)) {
                resolve(this.turnFinalSourceBySession.get(sessionId) || 'sse');
                return;
            }
            const list = this.turnFinalWaitersBySession.get(sessionId) || [];
            list.push(() => {
                resolve(this.turnFinalSourceBySession.get(sessionId) || 'sse');
            });
            this.turnFinalWaitersBySession.set(sessionId, list);
            if (this.turnFinalAtBySession.has(sessionId)) {
                this.scheduleTurnFinalQuiet(sessionId);
            }
            this.startRescueTimer(sessionId);
        });
    }

    private isSessionAwaitingFinal(sessionId: string): boolean {
        if (!sessionId) return false;
        if (this.turnFinalResolvedBySession.has(sessionId)) return false;
        if (!this.turnFinalWaitersBySession.has(sessionId)) return false;
        return this.turnStateBySession.has(sessionId);
    }

    private isNonFinalResyncTakeover(sessionId: string): boolean {
        if (!sessionId) return false;
        if (this.turnFinalResolvedBySession.has(sessionId)) return false;
        if (!this.turnStateBySession.has(sessionId)) return false;
        if ((this.turnRecoveryModeBySession.get(sessionId) || 'sse') !== 'resync') return false;
        if (this.turnFinalAtBySession.has(sessionId)) return false;
        return true;
    }

    private stopNonFinalResyncLoop(sessionId: string, reason: string): void {
        if (!sessionId) return;
        const timer = this.turnResyncLoopTimerBySession.get(sessionId);
        if (timer) {
            clearTimeout(timer);
            this.turnResyncLoopTimerBySession.delete(sessionId);
            this.logUiDebug(`EXT: resync.loop.stop | sessionId=${sessionId} | reason=${reason}`);
        }
    }

    private armNonFinalResyncLoop(sessionId: string, reason: string): void {
        if (!this.isNonFinalResyncTakeover(sessionId)) return;
        if (this.turnFinalWaitersBySession.has(sessionId)) return;
        if (this.hasInteractiveBlocker(sessionId)) {
            this.logUiDebug(`EXT: resync.loop.pause | sessionId=${sessionId} | reason=interactive-blocker`);
            return;
        }
        const existing = this.turnResyncLoopTimerBySession.get(sessionId);
        if (existing) {
            clearTimeout(existing);
        }
        const timer = setTimeout(() => {
            this.turnResyncLoopTimerBySession.delete(sessionId);
            if (!this.isNonFinalResyncTakeover(sessionId)) return;
            if (this.hasInteractiveBlocker(sessionId)) {
                this.logUiDebug(`EXT: resync.loop.pause | sessionId=${sessionId} | reason=interactive-blocker`);
                return;
            }
            this.logUiDebug(`EXT: resync.loop.fire | sessionId=${sessionId}`);
            void this.resyncForChatResolve(sessionId, 'loop-non-final');
        }, this.resyncLoopDelayMs);
        this.turnResyncLoopTimerBySession.set(sessionId, timer);
        this.logUiDebug(`EXT: resync.loop.arm | sessionId=${sessionId} | delayMs=${this.resyncLoopDelayMs} | reason=${reason}`);
    }

    private beginResyncRecovery(sessionId: string, reason: string): number {
        this.stopNonFinalResyncLoop(sessionId, `begin:${reason}`);
        const nextEpoch = (this.turnResyncEpochBySession.get(sessionId) || 0) + 1;
        this.turnResyncEpochBySession.set(sessionId, nextEpoch);
        this.turnRecoveryModeBySession.set(sessionId, 'resync');
        this.logUiDebug(`EXT: resync.mode | sessionId=${sessionId} | mode=resync | epoch=${nextEpoch} | reason=${reason}`);
        return nextEpoch;
    }

    private isResyncRunActive(sessionId: string, epoch: number): boolean {
        if (!sessionId) return false;
        if (this.turnFinalResolvedBySession.has(sessionId)) return false;
        const mode = this.turnRecoveryModeBySession.get(sessionId) || 'sse';
        if (mode !== 'resync') return false;
        return (this.turnResyncEpochBySession.get(sessionId) || 0) === epoch;
    }

    private maybeRecoverSseFromResync(sessionId: string | undefined, msgId: string | undefined, reason: string): void {
        if (!sessionId || !msgId) return;
        if (!this.isSessionAwaitingFinal(sessionId)) return;
        if ((this.turnRecoveryModeBySession.get(sessionId) || 'sse') !== 'resync') return;
        if (this.authoritativeIdleResyncBySession.has(sessionId)) {
            this.logUiDebug(`EXT: resync.keep.by-sse | sessionId=${sessionId} | msgId=${msgId} | reason=${reason} | owner=session-idle-final`);
            return;
        }
        if (this.subagentToParentSessionMap.has(sessionId)) {
            const rootSessionId = this.subagentToParentSessionMap.get(sessionId) || sessionId;
            this.logUiDebug(`EXT: resync.root.recover.blocked | rootSessionId=${rootSessionId} | targetSessionId=${sessionId} | reason=subagent-final | source=sse`);
            return;
        }
        const finalMsgId = this.getFinalizingMsgId(sessionId);
        if (finalMsgId && finalMsgId !== msgId) return;
        const nextEpoch = (this.turnResyncEpochBySession.get(sessionId) || 0) + 1;
        this.turnResyncEpochBySession.set(sessionId, nextEpoch);
        this.turnRecoveryModeBySession.set(sessionId, 'sse');
        this.stopNonFinalResyncLoop(sessionId, `sse-recover-final:${reason}`);
        this.logUiDebug(`EXT: resync.abort.by-sse | sessionId=${sessionId} | msgId=${msgId} | epoch=${nextEpoch} | reason=${reason}`);
        this.startRescueTimer(sessionId);
    }

    private maybeRecoverSseFromResyncBySessionEvent(sessionId: string | undefined, reason: string): void {
        if (!sessionId) return;
        if ((this.turnRecoveryModeBySession.get(sessionId) || 'sse') !== 'resync') return;
        if (!this.turnStateBySession.has(sessionId)) return;
        if (this.turnFinalAtBySession.has(sessionId)) return;
        if (this.authoritativeIdleResyncBySession.has(sessionId)) {
            this.logUiDebug(`EXT: resync.keep.by-sse | sessionId=${sessionId} | reason=${reason} | owner=session-idle-final`);
            return;
        }
        if (this.subagentToParentSessionMap.has(sessionId)) {
            const rootSessionId = this.subagentToParentSessionMap.get(sessionId) || sessionId;
            this.logUiDebug(`EXT: resync.root.recover.blocked | rootSessionId=${rootSessionId} | targetSessionId=${sessionId} | reason=subagent-sse | source=sse`);
            return;
        }
        const nextEpoch = (this.turnResyncEpochBySession.get(sessionId) || 0) + 1;
        this.turnResyncEpochBySession.set(sessionId, nextEpoch);
        this.turnRecoveryModeBySession.set(sessionId, 'sse');
        this.stopNonFinalResyncLoop(sessionId, `sse-recover-event:${reason}`);
        this.logUiDebug(`EXT: resync.abort.by-sse | sessionId=${sessionId} | epoch=${nextEpoch} | reason=${reason}`);
        this.startRescueTimer(sessionId);
    }

    private triggerImmediateResyncForAwaitingFinals(reason: string): void {
        const sessions = Array.from(this.turnFinalWaitersBySession.keys());
        for (const sessionId of sessions) {
            if (!this.isSessionAwaitingFinal(sessionId)) continue;
            this.logUiDebug(`EXT: rescue.immediate | sessionId=${sessionId} | reason=${reason}`);
            void this.resyncForChatResolve(sessionId, `immediate:${reason}`);
        }
    }

    private resolveTurnFinal(sessionId: string, reason: string): void {
        if (!sessionId) return;
        if (this.turnFinalResolvedBySession.has(sessionId)) return;
        const resolvedFinalMsgId = this.turnFinalMsgIdBySession.get(sessionId) || this.finalizingMsgIdBySession.get(sessionId);
        const isSubagentSession = this.subagentToParentSessionMap.has(sessionId);
        const allowWithoutFinalMsg = reason === 'session-error' || reason === 'session-error-abort' || isSubagentSession;
        if (!resolvedFinalMsgId && !allowWithoutFinalMsg) {
            this.logUiDebug(`EXT: turn.resolve.skip | sessionId=${sessionId} | reason=${reason} | guard=missing-final-msg`);
            return;
        }
        this.clearPendingMainFinalGate(sessionId, `resolved:${reason}`);
        this.turnFinalResolvedBySession.add(sessionId);
        this.lockedFinalSettleAttemptsBySession.delete(sessionId);
        this.stopNonFinalResyncLoop(sessionId, `resolved:${reason}`);
        this.stopRescueWatchdog(sessionId, reason);
        const waiters = this.turnFinalWaitersBySession.get(sessionId);
        if (waiters && waiters.length) {
            waiters.splice(0).forEach((fn) => fn());
        } else if (!isSubagentSession) {
            this.emitChatEvents([{
                type: 'turnResolved',
                sessionId,
                assistantMsgId: resolvedFinalMsgId,
                messageId: resolvedFinalMsgId,
                finalizeReason: reason,
                source: this.turnFinalSourceBySession.get(sessionId) || 'sse'
            }]);
        }
    }

    private resetFalsePositiveFinal(sessionId: string, reason: string): void {
        if (!sessionId) return;

        const resetCount = (this.falsePositiveResetCountBySession.get(sessionId) || 0) + 1;
        this.falsePositiveResetCountBySession.set(sessionId, resetCount);
        this.logUiDebug(`EXT: fp.reset | sessionId=${sessionId} | reason=${reason} | resetCount=${resetCount}`);

        // Clear all 6 finalization maps
        this.turnFinalAtBySession.delete(sessionId);
        this.finalizingMsgIdBySession.delete(sessionId);
        this.turnFinalMsgIdBySession.delete(sessionId);
        this.turnFinalSourceBySession.delete(sessionId);
        this.turnSseTextAtBySession.delete(sessionId);

        // Clear all 5 settle counters
        this.turnSettleAttemptsBySession.delete(sessionId);
        this.turnSettleLastLenBySession.delete(sessionId);
        this.turnSettleStableCountBySession.delete(sessionId);
        this.turnSettleLastFingerprintBySession.delete(sessionId);
        this.turnSettleNoDeltaCountBySession.delete(sessionId);
        this.lockedFinalSettleAttemptsBySession.delete(sessionId);

        // Cancel SSE drain timer
        const sseDrain = this.turnSseDrainTimerBySession.get(sessionId);
        if (sseDrain) {
            clearTimeout(sseDrain);
            this.turnSseDrainTimerBySession.delete(sessionId);
        }

        // Stop current watchdog and re-arm rescue timer to wait for true final
        this.stopRescueWatchdog(sessionId, `fp-reset:${reason}`);
        this.turnRecoveryModeBySession.set(sessionId, 'sse');
        this.startRescueTimer(sessionId);
        this.logUiDebug(`EXT: fp.reset.complete | sessionId=${sessionId} | resetCount=${resetCount} | mode=sse`);
    }

    private scheduleSseDrainConfirm(sessionId: string): void {
        if (!sessionId) return;
        if (this.turnFinalResolvedBySession.has(sessionId)) return;
        if (!this.turnFinalAtBySession.has(sessionId)) return;
        const runId = this.turnRescueRunIdBySession.get(sessionId) || 0;
        const existing = this.turnSseDrainTimerBySession.get(sessionId);
        if (existing) {
            clearTimeout(existing);
        }
        this.stopRescueWatchdog(sessionId, 'sse-active');
        this.turnRescueRunIdBySession.set(sessionId, runId);
        const timer = setTimeout(() => {
            this.turnSseDrainTimerBySession.delete(sessionId);
            void this.runResyncSettleCheck(sessionId, 'sse-drain');
        }, this.sseDrainQuietMs);
        this.turnSseDrainTimerBySession.set(sessionId, timer);
    }

    private async runResyncSettleCheck(sessionId: string, reason: string): Promise<void> {
        if (this.nativeBackend) { await this.reconcileNativeExecution(sessionId); return; }
        if (!sessionId) return;
        if (this.turnFinalResolvedBySession.has(sessionId)) return;
        if (this.hasInteractiveBlocker(sessionId)) {
            this.logUiDebug(`EXT: rescue.pause | sessionId=${sessionId} | reason=interactive-blocker`);
            return;
        }
        const isLockedSettle = reason === 'resync-final-locked';
        if (isLockedSettle) {
            const attempts = (this.lockedFinalSettleAttemptsBySession.get(sessionId) || 0) + 1;
            this.lockedFinalSettleAttemptsBySession.set(sessionId, attempts);
            this.logUiDebug(`EXT: settle.locked.attempt | sessionId=${sessionId} | attempts=${attempts} | max=${this.lockedFinalSettleMaxAttempts}`);
            if (attempts >= this.lockedFinalSettleMaxAttempts) {
                this.logUiDebug(`EXT: settle.locked.reset | sessionId=${sessionId} | attempts=${attempts} | action=fp-reset`);
                this.resetFalsePositiveFinal(sessionId, `locked-settle-max:${attempts}`);
                return;
            }
        }
        const inFastPath = reason === 'sse-drain' || reason === 'sse-drain-pass2' || reason === 'tool-terminal' || isLockedSettle;
        if (!inFastPath) {
            await this.resyncForChatResolve(sessionId, `settle:${reason}`);
        }
        if (this.turnFinalResolvedBySession.has(sessionId)) return;
        const finalMsgId = this.getFinalizingMsgId(sessionId);
        if (!finalMsgId) {
            // FP detection: turnFinalAtBySession set but no finalizingMsgId - false-positive state
            if (this.turnFinalAtBySession.has(sessionId)) {
                this.logUiDebug(`EXT: fp.detect | sessionId=${sessionId} | location=settle-check | reason=${reason}`);
                this.resetFalsePositiveFinal(sessionId, `settle:${reason}`);
                return;
            }
            this.startRescueTimer(sessionId);
            return;
        }
        const attempts = (this.turnSettleAttemptsBySession.get(sessionId) || 0) + 1;
        this.turnSettleAttemptsBySession.set(sessionId, attempts);
        const len = this.assistantTextLengths.get(finalMsgId) || 0;
        const prevLen = this.turnSettleLastLenBySession.get(sessionId);
        let stable = this.turnSettleStableCountBySession.get(sessionId) || 0;
        if (len > 0) {
            if (prevLen === len) {
                stable += 1;
            } else {
                stable = 1;
                this.turnSettleLastLenBySession.set(sessionId, len);
            }
        }
        this.turnSettleStableCountBySession.set(sessionId, stable);
        if (this.finalizingMsgIdBySession.has(sessionId) && len > 0 && stable >= 1 && !this.hasPendingOrRunningTools(sessionId)) {
            this.logUiDebug(`EXT: settle.fast | sessionId=${sessionId} | reason=final-locked | msgId=${finalMsgId} | len=${len} | stable=${stable}`);
            this.resolveTurnFinal(sessionId, 'settle-fast-final-locked');
            return;
        }
        const fingerprint = this.getAssistantFingerprint(finalMsgId);
        const prevFingerprint = this.turnSettleLastFingerprintBySession.get(sessionId);
        let noDeltaCount = this.turnSettleNoDeltaCountBySession.get(sessionId) || 0;
        if (prevFingerprint === fingerprint) {
            noDeltaCount += 1;
        } else {
            noDeltaCount = 0;
            this.turnSettleLastFingerprintBySession.set(sessionId, fingerprint);
        }
        this.turnSettleNoDeltaCountBySession.set(sessionId, noDeltaCount);
        const lastSseAppliedAt = this.lastSseAtBySession.get(sessionId) || 0;
        const sseSilent = !lastSseAppliedAt || (Date.now() - lastSseAppliedAt >= this.rescueStartDelayMs);
        const complete = inFastPath
            ? (len > 0 && stable >= 2)
            : (noDeltaCount >= this.settleNoDeltaThreshold && sseSilent);
        this.logUiDebug(`EXT: settle.check | sessionId=${sessionId} | reason=${reason} | msgId=${finalMsgId} | len=${len} | stable=${stable} | attempts=${attempts} | noDelta=${noDeltaCount} | sseSilent=${String(sseSilent)} | complete=${complete}`);
        const emptyIdleFinalConfirmed = reason === 'sse-drain-pass2'
            && len === 0
            && this.turnFinalSourceBySession.get(sessionId) === 'session-idle'
            && this.finalizingMsgIdBySession.get(sessionId) === finalMsgId
            && !this.hasPendingOrRunningTools(sessionId);
        if (emptyIdleFinalConfirmed) {
            this.logUiDebug(`EXT: settle.empty-idle | sessionId=${sessionId} | msgId=${finalMsgId} | action=resolve`);
            this.resolveTurnFinal(sessionId, 'settle-empty-idle');
            return;
        }
        if (complete) {
            const reasonLabel = noDeltaCount >= this.settleNoDeltaThreshold && sseSilent
                ? 'settle-no-delta'
                : 'settle-complete';
            this.resolveTurnFinal(sessionId, reasonLabel);
            return;
        }
        if (
            reason === 'sse-drain'
            && !this.hasPendingOrRunningTools(sessionId)
            && ((len > 0 && stable === 1) || (
                len === 0
                && this.turnFinalSourceBySession.get(sessionId) === 'session-idle'
                && this.finalizingMsgIdBySession.get(sessionId) === finalMsgId
            ))
        ) {
            const existing = this.turnSseDrainTimerBySession.get(sessionId);
            if (existing) {
                clearTimeout(existing);
            }
            const timer = setTimeout(() => {
                this.turnSseDrainTimerBySession.delete(sessionId);
                void this.runResyncSettleCheck(sessionId, 'sse-drain-pass2');
            }, this.sseDrainPass2DelayMs);
            this.turnSseDrainTimerBySession.set(sessionId, timer);
            this.logUiDebug(`EXT: settle.pass2.schedule | sessionId=${sessionId} | delayMs=${this.sseDrainPass2DelayMs} | msgId=${finalMsgId} | len=${len}`);
            return;
        }
        this.startRescueTimer(sessionId);
    }

    private startRescueTimer(sessionId: string): void {
        if (!sessionId) return;
        if (this.turnFinalResolvedBySession.has(sessionId)) return;
        if (!this.turnFinalWaitersBySession.has(sessionId)) return;
        if (this.hasInteractiveBlocker(sessionId)) {
            this.logUiDebug(`EXT: rescue.pause | sessionId=${sessionId} | reason=interactive-blocker`);
            return;
        }
        if (this.groupedResyncActivityEnabled) {
            const groupedSseAt = this.getGroupedSseFreshness(sessionId) || 0;
            const groupedProgressAt = this.getGroupedProgressFreshness(sessionId) || 0;
            const activeAt = Math.max(groupedSseAt, groupedProgressAt);
            const rootSseAt = this.lastSseAtBySession.get(sessionId) || 0;
            const rootProgressAt = this.lastProgressAtBySession.get(sessionId) || 0;
            const rootActiveAt = Math.max(rootSseAt, rootProgressAt);
            if (activeAt && (Date.now() - activeAt < this.rescueStartDelayMs)) {
                if (rootActiveAt && (Date.now() - rootActiveAt >= this.rescueStartDelayMs)) {
                    this.logUiDebug(`EXT: rescue.defer.override | sessionId=${sessionId} | reason=root-stale`);
                } else {
                    this.logUiDebug(`EXT: rescue.defer | sessionId=${sessionId} | reason=grouped-activity`);
                    return;
                }
            }
        }
        const existing = this.turnRescueTimerBySession.get(sessionId);
        if (existing) {
            clearTimeout(existing);
        }
        const delayMs = this.rescueStartDelayMs;
        const timer = setTimeout(() => {
            this.startRescueWatchdog(sessionId);
        }, delayMs);
        this.turnRescueTimerBySession.set(sessionId, timer);
        this.logUiDebug(`EXT: wait.final.start | sessionId=${sessionId} | rescueDelayMs=${delayMs}`);
    }

    private resetRescueTimer(sessionId: string): void {
        if (!sessionId) return;
        if (!this.turnFinalWaitersBySession.has(sessionId)) return;
        if (this.turnFinalResolvedBySession.has(sessionId)) return;
        if (this.turnSseDrainTimerBySession.has(sessionId)) return;
        this.startRescueTimer(sessionId);
        this.logUiDebug(`EXT: wait.final.reset | sessionId=${sessionId}`);
    }

    private startRescueWatchdog(sessionId: string): void {
        if (!sessionId) return;
        if (this.turnFinalResolvedBySession.has(sessionId)) return;
        if (!this.turnFinalWaitersBySession.has(sessionId)) return;
        if (this.hasInteractiveBlocker(sessionId)) {
            this.logUiDebug(`EXT: rescue.pause | sessionId=${sessionId} | reason=interactive-blocker`);
            return;
        }
        const runId = Date.now();
        this.turnRescueRunIdBySession.set(sessionId, runId);
        this.logUiDebug(`EXT: watchdog.start | sessionId=${sessionId}`);
        void this.resyncForChatResolve(sessionId, 'watchdog-timeout')
            .finally(() => {
                const delayTimer = setTimeout(() => {
                    this.watchdogDrainDelayTimerBySession.delete(sessionId);
                    if (this.turnFinalResolvedBySession.has(sessionId)) {
                        this.logUiDebug(`EXT: watchdog.drain-delay.resolved-guard | sessionId=${sessionId} | resolved=true`);
                        return;
                    }
                    if (this.turnFinalAtBySession.has(sessionId)) {
                        this.logUiDebug(`EXT: watchdog.drain-delay.final-locked | sessionId=${sessionId} | delayMs=${this.watchdogDrainDelayMs}`);
                        this.scheduleSseDrainConfirm(sessionId);
                        return;
                    }
                    this.logUiDebug(`EXT: watchdog.drain-delay.no-final | sessionId=${sessionId} | delayMs=${this.watchdogDrainDelayMs}`);
                    this.startRescueTimer(sessionId);
                }, this.watchdogDrainDelayMs);
                this.watchdogDrainDelayTimerBySession.set(sessionId, delayTimer);
                this.logUiDebug(`EXT: watchdog.drain-delay.start | sessionId=${sessionId} | delayMs=${this.watchdogDrainDelayMs}`);
            });
    }

    private stopRescueWatchdog(sessionId: string, reason: string): void {
        if (!sessionId) return;
        const existing = this.turnRescueTimerBySession.get(sessionId);
        if (existing) {
            clearTimeout(existing);
        }
        this.turnRescueTimerBySession.delete(sessionId);
        this.turnRescueRunIdBySession.delete(sessionId);
        const drain = this.turnSseDrainTimerBySession.get(sessionId);
        if (drain) {
            clearTimeout(drain);
            this.turnSseDrainTimerBySession.delete(sessionId);
        }
        this.logUiDebug(`EXT: watchdog.stop | sessionId=${sessionId} | reason=${reason}`);
    }


    private resolveFinalAssistantFromExport(exportJson: any, userMsgId: string): {
        userMsgId: string;
        assistantMsgId: string | null;
        assistantMsgIdsAll: string[];
        chosenFinish: string | null;
        chosenTimeCompleted: number | null;
        chosenTimeCreated: number | null;
    } {
        const rawMessages = Array.isArray(exportJson?.messages) ? exportJson.messages : [];
        const candidates = rawMessages.filter((message: any) =>
            message?.info?.role === 'assistant' && message?.info?.parentID === userMsgId
        );

        const getTimeCreated = (message: any): number => {
            const v = message?.info?.time?.created ?? message?.time?.created;
            return typeof v === 'number' ? v : -Infinity;
        };

        const getTimeCompleted = (message: any): number => {
            const v = message?.info?.time?.completed ?? message?.time?.completed;
            return typeof v === 'number' ? v : -Infinity;
        };

        const assistantMsgIdsAll = candidates
            .slice()
            .sort((a: any, b: any) => getTimeCreated(a) - getTimeCreated(b))
            .map((message: any) => message?.info?.id)
            .filter((id: any) => typeof id === 'string');

        if (!candidates.length) {
            return {
                userMsgId,
                assistantMsgId: null,
                assistantMsgIdsAll,
                chosenFinish: null,
                chosenTimeCompleted: null,
                chosenTimeCreated: null
            };
        }

        const stopCandidates = candidates.filter((message: any) => message?.info?.finish === 'stop');
        const pickFrom = stopCandidates.length ? stopCandidates : candidates;

        let best = pickFrom[0];
        let bestScore = Math.max(getTimeCompleted(best), getTimeCreated(best));
        for (let i = 1; i < pickFrom.length; i++) {
            const candidate = pickFrom[i];
            const score = Math.max(getTimeCompleted(candidate), getTimeCreated(candidate));
            if (score > bestScore) {
                best = candidate;
                bestScore = score;
            }
        }

        const assistantMsgId = typeof best?.info?.id === 'string' ? best.info.id : null;
        const chosenFinish = typeof best?.info?.finish === 'string' ? best.info.finish : null;
        const chosenTimeCompleted = Number.isFinite(getTimeCompleted(best)) ? getTimeCompleted(best) : null;
        const chosenTimeCreated = Number.isFinite(getTimeCreated(best)) ? getTimeCreated(best) : null;

        return {
            userMsgId,
            assistantMsgId,
            assistantMsgIdsAll,
            chosenFinish,
            chosenTimeCompleted,
            chosenTimeCreated
        };
    }

    public async resolveUserMessageUpgrade(sessionId: string): Promise<
        | { status: 'ok'; localKey: string | null; userMsgId: string | null; assistantMsgId: string | null; assistantMsgIdsAll: string[]; chosenFinish: string | null; chosenTimeCompleted: number | null; chosenTimeCreated: number | null }
        | { status: 'pending'; localKey: string | null; userMsgId: string | null; awaitingAssistantIdFromExport: true; reason: string }
        | { status: 'error'; localKey: string | null; userMsgId: string | null; awaitingAssistantIdFromExport: true; reason: string }
    > {
        if (!sessionId) {
            return { status: 'pending', localKey: null, userMsgId: null, awaitingAssistantIdFromExport: true, reason: 'missing-session' };
        }
        const state = this.turnStateBySession.get(sessionId);
        if (!state) {
            // this.logUiDebug(`[DBG_EXPORT_PENDING] session=${sessionId} reason=no-turn-state`);
            return { status: 'pending', localKey: null, userMsgId: null, awaitingAssistantIdFromExport: true, reason: 'no-turn-state' };
        }
        if (state.exportInFlight) {
            // this.logUiDebug(`[DBG_EXPORT_PENDING] session=${sessionId} reason=in-flight`);
            return { status: 'pending', localKey: state.pendingUserLocalKey || null, userMsgId: state.resolvedUserMsgId || null, awaitingAssistantIdFromExport: true, reason: 'in-flight' };
        }

        const assistantMsgId = state.assistantMsgId;
        const localKey = state.pendingUserLocalKey || null;
        const binding = this.protocolBinding;
        const native = binding?.native;
        const nativeRoot = native ? this.getAppendRootUserMsgId(sessionId) || this.currentTurnUserMsgIdBySession.get(sessionId) : undefined;
        const nativeUsers = native ? new Set(this.getCurrentTurnMessageIds(sessionId).userMessageIds) : undefined;

        if (!assistantMsgId || !assistantMsgId.startsWith('msg_')) {
            // this.logUiDebug(`[DBG_EXPORT_PENDING] session=${sessionId} reason=missing-assistantMsgId`);
            return { status: 'pending', localKey, userMsgId: state.resolvedUserMsgId || null, awaitingAssistantIdFromExport: true, reason: 'missing-assistantMsgId' };
        }

        // this.logUiDebug(`[DBG_EXPORT_RESOLVE] session=${sessionId} assistantMsgId=${assistantMsgId} userLocal=${localKey || 'null'}`);
        state.exportInFlight = true;

        try {
            const parseExportForUpgrade = (data: any):
                | { ok: true; userMsgId: string; resolved: any; rawMessages: any[] }
                | { ok: false; reason: string; userMsgId: string | null; rawMessages: any[] } => {
                const rawMessages = Array.isArray(data?.messages) ? data.messages : [];
                const assistantMatches = rawMessages.filter((message: any) =>
                    message?.info?.id === assistantMsgId &&
                    message?.info?.role === 'assistant'
                );

                if (assistantMatches.length !== 1) {
                    return {
                        ok: false,
                        reason: 'assistant-match-count',
                        userMsgId: state.resolvedUserMsgId || null,
                        rawMessages
                    };
                }

                const parentId = assistantMatches[0]?.info?.parentID;
                const userMsgId = typeof parentId === 'string' ? parentId : null;
                if (!userMsgId || !userMsgId.startsWith('msg_')) {
                    return { ok: false, reason: 'invalid-user-parent', userMsgId: null, rawMessages };
                }

                if (nativeUsers?.size && !nativeUsers.has(userMsgId) || state.resolvedUserMsgId && state.resolvedUserMsgId !== userMsgId) {
                    return {
                        ok: false,
                        reason: 'stale-parent-mismatch',
                        userMsgId: state.resolvedUserMsgId || null,
                        rawMessages
                    };
                }

                const resolved = this.resolveFinalAssistantFromExport(data, userMsgId);
                return { ok: true, userMsgId, resolved, rawMessages };
            };

            const fallbackReasons = new Set(['assistant-match-count', 'invalid-user-parent', 'stale-parent-mismatch']);
            const upgradeStartedAt = Date.now();
            let exportSource: 'recent' | 'full' | 'native-window' = native ? 'native-window' : 'recent';
            let exportData = native ? { messages: (nativeRoot && typeof native.executionProjection === 'function'
                ? await native.executionProjection(sessionId, nativeRoot, assistantMsgId) : await native.projection(sessionId)).messages }
                : await this.exportSessionRecent(sessionId, 120);
            if (state !== this.turnStateBySession.get(sessionId) || binding !== this.protocolBinding || binding && !binding.isCurrent()) {
                return { status: 'pending', localKey, userMsgId: null, awaitingAssistantIdFromExport: true, reason: 'stale-upgrade-binding' };
            }
            let parsed = parseExportForUpgrade(exportData);

            if (!native && !parsed.ok && fallbackReasons.has(parsed.reason)) {
                exportSource = 'full';
                exportData = await this.exportSession(sessionId);
                parsed = parseExportForUpgrade(exportData);
            }

            this.logUiDebug(`EXT: export.resolve.path | sessionId=${sessionId} | source=${exportSource} | ok=${String(parsed.ok)} | elapsedMs=${Date.now()-upgradeStartedAt}${parsed.ok ? '' : ` | reason=${parsed.reason}`}`);

            if (!parsed.ok) {
                return {
                    status: 'pending',
                    localKey,
                    userMsgId: parsed.userMsgId,
                    awaitingAssistantIdFromExport: true,
                    reason: parsed.reason
                };
            }

            const { userMsgId, resolved, rawMessages } = parsed;
            const rootUserMsgId = this.getAppendRootUserMsgId(sessionId)
                || userMsgId;
            state.resolvedUserMsgId = rootUserMsgId;
            // this.logUiDebug(`[DBG_EXPORT_FINAL] userMsgId=${resolved.userMsgId} assistantMsgIdsAll=[${resolved.assistantMsgIdsAll.join(', ')}] chosen=${resolved.assistantMsgId || 'null'} finish=${resolved.chosenFinish || 'null'} completed=${resolved.chosenTimeCompleted ?? 'null'} created=${resolved.chosenTimeCreated ?? 'null'}`);

            if (!resolved.assistantMsgIdsAll.length) {
                const tail = rawMessages.slice(-5).map((message: any) => {
                    const id = message?.info?.id || 'null';
                    const role = message?.info?.role || 'null';
                    const parentID = message?.info?.parentID || 'null';
                    const finish = message?.info?.finish || 'null';
                    return `{id=${id} role=${role} parentID=${parentID} finish=${finish}}`;
                });
                // this.logUiDebug(`[DBG_EXPORT_EMPTY] userMsgId=${userMsgId} tail=${tail.join(' ')}`);
            }

            if (resolved.assistantMsgId && state.lastResolvedAssistantMsgId && resolved.assistantMsgId !== state.lastResolvedAssistantMsgId) {
                // this.logUiDebug(`[DBG_EXPORT_OVERWRITE] assistantId updated from ${state.lastResolvedAssistantMsgId} -> ${resolved.assistantMsgId}`);
            }

            state.exportResolved = true;
            if (resolved.assistantMsgId) {
                state.lastResolvedAssistantMsgId = resolved.assistantMsgId;
            }

            if (resolved.assistantMsgId) {
                if (this.gitUndoAvailable) {
                    await this.gitUndo?.finalizeBinding(
                        sessionId,
                        state.pendingAssistantTmpKey,
                        resolved.assistantMsgId,
                        rootUserMsgId || undefined,
                        {
                            allowNoCommitTerminal: Boolean(
                                state.noCommitTerminalTmpKey
                                && state.pendingAssistantTmpKey
                                && state.noCommitTerminalTmpKey === state.pendingAssistantTmpKey
                            )
                        }
                    );
                }
            }

            return {
                status: 'ok',
                localKey,
                userMsgId: rootUserMsgId,
                assistantMsgId: resolved.assistantMsgId,
                assistantMsgIdsAll: resolved.assistantMsgIdsAll,
                chosenFinish: resolved.chosenFinish,
                chosenTimeCompleted: resolved.chosenTimeCompleted,
                chosenTimeCreated: resolved.chosenTimeCreated
            };
        } catch (error) {
            const reason = `export-error:${String(error)}`;
            // this.logUiDebug(`[DBG_EXPORT_PENDING] session=${sessionId} reason=${reason}`);
            return { status: 'error', localKey, userMsgId: state.resolvedUserMsgId || null, awaitingAssistantIdFromExport: true, reason };
        } finally {
            state.exportInFlight = false;
        }
    }

    public setSessionId(sessionId: string | undefined): void {
        this.currentSessionId = sessionId;
    }

    public getSessionId(): string | undefined {
        return this.currentSessionId;
    }

    public getTurnAssistantMsgId(sessionId: string): string | undefined {
        if (!sessionId) return undefined;
        const state = this.turnStateBySession.get(sessionId);
        const candidate = state?.lastResolvedAssistantMsgId || state?.assistantMsgId;
        if (typeof candidate !== 'string') return undefined;
        return candidate.startsWith('msg_') ? candidate : undefined;
    }

    public async getSessionMessageDetail(sessionId: string, messageID: string): Promise<SessionMessageDetail> {
        if (this.nativeBackend) {
            return this.nativeBackend.message(sessionId, messageID);
        }
        const encodedSession = encodeURIComponent(sessionId);
        const encodedMessage = encodeURIComponent(messageID);
        this.logUiDebug(`[EXT][AUTH_DIFF] detail.fetch.start | sessionId=${sessionId} | messageId=${messageID}`);
        const detail = await this.requestJson<SessionMessageDetail>('GET', `/session/${encodedSession}/message/${encodedMessage}`);
        const hasInfo = Boolean(detail?.info);
        const partCount = Array.isArray(detail?.parts) ? detail.parts.length : 0;
        this.logUiDebug(`[EXT][AUTH_DIFF] detail.fetch.done | sessionId=${sessionId} | messageId=${messageID} | hasInfo=${String(hasInfo)} | partCount=${partCount}`);
        return detail;
    }

    /**
     * OpenCode message detail is expected as `{ info, parts }`; changed-file data is exposed
     * at `info.summary.diffs`. Static API inspection in this repository does not provide a
     * narrower type, so this normalizer accepts common diff entry path fields defensively.
     */
    public extractFilesFromMessageSummaryDiffs(detail: SessionMessageDetail | undefined, context: { sessionId?: string; messageId?: string } = {}): string[] {
        const diffs = detail?.info?.summary?.diffs;
        if (!Array.isArray(diffs)) return [];
        const rawPaths: string[] = [];
        for (const diff of diffs) {
            if (!diff || typeof diff !== 'object') continue;
            const candidates = [
                diff.path,
                diff.file,
                diff.filePath,
                diff.filename,
                diff.name,
                diff.oldPath,
                diff.newPath,
                diff.from,
                diff.to
            ];
            for (const candidate of candidates) {
                if (typeof candidate === 'string' && candidate.trim()) rawPaths.push(candidate.trim());
            }
        }
        const files = normalizeTouchedFiles(this.workspaceRoot, rawPaths).sort();
        if (diffs.length > 0 && files.length === 0) {
            this.logUiDebug(`[EXT][AUTH_DIFF] detail.drop | sessionId=${context.sessionId || 'null'} | messageId=${context.messageId || 'null'} | reason=no-files-from-nonempty-diffs | diffCount=${diffs.length}`);
        }
        return files;
    }

    public async getAuthoritativeDiffFileSet(input: {
        sessionId: string;
        rootUserMessageId?: string;
        latestAppendUserMessageId?: string;
    }): Promise<AuthoritativeDiffFileSetResult> {
        const queriedIds = Array.from(new Set([
            input.rootUserMessageId,
            input.latestAppendUserMessageId
        ].filter((id): id is string => typeof id === 'string' && id.startsWith('msg_'))));
        const native = this.nativeBackend;
        if (native) {
            // V2 user messages have no V1 summary.diffs. The native turn-diff
            // endpoint includes steered prompts and child writes in its range.
            if (!queriedIds.length) return { files: [], queriedIds, missingIds: [], source: 'native-turn-diff' };
            try {
                const paths = await native.controls.changedFiles(input.sessionId, queriedIds[0], queriedIds[1]);
                const files = normalizeTouchedFiles(this.workspaceRoot, paths).sort();
                this.logUiDebug(`[EXT][AUTH_DIFF] native.done | sessionId=${input.sessionId} | queriedIds=${queriedIds.join(',')} | fileCount=${files.length}`);
                return { files, queriedIds, missingIds: [], source: 'native-turn-diff' };
            } catch (error) {
                this.logUiDebug(`[EXT][AUTH_DIFF] native.failed | sessionId=${input.sessionId} | queriedIds=${queriedIds.join(',')} | err=${String(error)}`);
                // Never broaden a failed range read to the workspace or newest turn.
                return { files: [], queriedIds, missingIds: queriedIds, source: 'native-turn-diff' };
            }
        }
        const missingIds: string[] = [];
        const fileSet = new Set<string>();
        this.logUiDebug(`[EXT][AUTH_DIFF] union.start | sessionId=${input.sessionId} | queriedIds=${queriedIds.join(',') || 'none'}`);
        for (const messageId of queriedIds) {
            try {
                const detail = await this.getSessionMessageDetail(input.sessionId, messageId);
                const files = this.extractFilesFromMessageSummaryDiffs(detail, { sessionId: input.sessionId, messageId });
                files.forEach((file) => fileSet.add(file));
                this.logUiDebug(`[EXT][AUTH_DIFF] union.detail | sessionId=${input.sessionId} | messageId=${messageId} | fileCount=${files.length}`);
            } catch (error) {
                missingIds.push(messageId);
                this.logUiDebug(`[EXT][AUTH_DIFF] detail.drop | sessionId=${input.sessionId} | messageId=${messageId} | reason=fetch-failed | err=${String(error)}`);
            }
        }
        const files = Array.from(fileSet).sort();
        this.logUiDebug(`[EXT][AUTH_DIFF] union.done | sessionId=${input.sessionId} | queriedIds=${queriedIds.join(',') || 'none'} | missingIds=${missingIds.join(',') || 'none'} | fileCount=${files.length}`);
        return { files, queriedIds, missingIds, source: 'message-summary-diffs' };
    }

    public async finalizeTurnBindingFromResolvedAssistant(sessionId: string, assistantMsgId: string): Promise<void> {
        if (!sessionId || !assistantMsgId || !assistantMsgId.startsWith('msg_')) return;
        if (!this.gitUndoAvailable) return;
        const state = this.turnStateBySession.get(sessionId);
        const tmpKey = state?.pendingAssistantTmpKey;
        if (!state || !tmpKey) {
            this.logUiDebug(`EXT: finalizeBinding.direct.skip | sessionId=${sessionId} assistantMsgId=${assistantMsgId} reason=missing-tmpKey`);
            return;
        }
        const userMsgId = this.getAppendRootUserMsgId(sessionId) || this.currentTurnUserMsgIdBySession.get(sessionId);
        state.lastResolvedAssistantMsgId = assistantMsgId;
        try {
            await this.gitUndo?.finalizeBinding(sessionId, tmpKey, assistantMsgId, userMsgId || undefined, {
                allowNoCommitTerminal: state.noCommitTerminalTmpKey === tmpKey
            });
            this.logUiDebug(`EXT: finalizeBinding.direct.ok | sessionId=${sessionId} assistantMsgId=${assistantMsgId} tmpKey=${tmpKey}`);
        } catch (error) {
            this.logUiDebug(`EXT: finalizeBinding.direct.fail | sessionId=${sessionId} assistantMsgId=${assistantMsgId} tmpKey=${tmpKey} err=${String(error)}`);
        }
    }

    public async promoteContinuationOwner(sessionId: string, ownerMsgId: string): Promise<void> {
        if (!sessionId || !ownerMsgId || !ownerMsgId.startsWith('msg_')) return;
        const postFinal = this.postFinalWatchStateBySession.get(sessionId);
        const changes = postFinal?.changes || [];
        await this.persistContinuationState(sessionId, ownerMsgId, 'watching', changes);
    }

    public async consolidateCurrentContinuationOwner(sessionId: string): Promise<void> {
        if (!sessionId || !this.gitUndoAvailable || !this.gitUndo) return;
        await this.gitUndo.consolidateCurrentContinuationOwner(sessionId);
    }

    private execute(args: string[]): Promise<string> {
        return this.processRunner.execute(args);
    }

    private executeStreaming(args: string[], sessionId: string, onEvent?: (event: ChatEvent) => void, stdinText?: string): Promise<void> {
        if (!sessionId) {
            throw new Error('Missing session ID for streaming process.');
        }
        return this.processRunner.executeStreaming(
            args,
            (line) => this.handleCliOutputLine(line, sessionId, onEvent),
            stdinText,
        );
    }

    private handleCliOutputLine(trimmed: string, ownerSessionId: string, onEvent?: (event: ChatEvent) => void): void {
        if (!trimmed) return;
                try {
                    const parsed = JSON.parse(trimmed);
                    const sessionId = parsed.sessionID as string | undefined;
                    if (sessionId && onEvent) {
                        onEvent({ type: 'session', sessionId });
                    }
                    // Transport ownership is not UI selection. Concurrent session output
                    // must never replace the session selected through setSessionId().
                    const messageId = parsed.part?.messageID || parsed.part?.messageId || parsed.messageID || parsed.messageId;
                    const assistantMsgId = typeof parsed.part?.messageID === 'string' ? parsed.part.messageID : undefined;
                    // if (assistantMsgId || messageId) {
                    //     this.logUiDebug(`[DBG_STDOUT_ID] type=${parsed.type || 'unknown'} session=${sessionId || 'null'} tmpKey=null messageID=${assistantMsgId || messageId || 'null'}`);
                    // }
                    const resolvedSessionId = sessionId || ownerSessionId;
                    if (assistantMsgId && resolvedSessionId) {
                        this.recordAssistantMsgId(resolvedSessionId, assistantMsgId);
                    }
                    if (messageId && onEvent) {
                        onEvent({ type: 'message', text: messageId, sessionId: resolvedSessionId });
                        this.registerMessageId(messageId, resolvedSessionId);
                        if (resolvedSessionId && typeof messageId === 'string') {
                            this.trackTurnMessageId(resolvedSessionId, messageId);
                        }
                    }
                    if (assistantMsgId && onEvent) {
                        onEvent({
                            type: 'assistantMessageMeta',
                            sessionId: resolvedSessionId,
                            assistantMsgId,
                            tmpKey: this.getPendingAssistantTmpKey(resolvedSessionId)
                        });
                    }
                    if (parsed.type === 'error') {
                        const errMsg = parsed.error?.data?.message || parsed.error?.message || 'Unknown CLI error';
                        if (onEvent) {
                            onEvent({ type: 'error', text: errMsg, sessionId: resolvedSessionId });
                        }
                        return;
                    }
                    if (parsed.type === 'tool_use' && parsed.part && parsed.part.tool === 'apply_patch') {
                        const patchText = parsed.part?.state?.input?.patchText || parsed.part?.state?.input?.patch;
                        const metadata = parsed.part?.state?.metadata;
                        const stateFiles = Array.isArray(metadata?.files) ? metadata.files : [];
                        const firstFile = stateFiles.length ? stateFiles[0] : null;
                        const metadataKeys = metadata && typeof metadata === 'object'
                            ? Object.keys(metadata).slice(0, 8).join(',')
                            : '';
                        const firstFileKeys = firstFile && typeof firstFile === 'object'
                            ? Object.keys(firstFile).slice(0, 10).join(',')
                            : '';
                        OpenCodeClient.outputChannel.appendLine(
                            `[DBG_APPLY_PATCH] status=${parsed.part?.state?.status || 'unknown'} ` +
                            `hasMetadata=${Boolean(metadata)} keys=[${metadataKeys}] files=${stateFiles.length} ` +
                            `firstKeys=[${firstFileKeys}] hasBefore=${Boolean(firstFile?.before)} ` +
                            `hasAfter=${Boolean(firstFile?.after)} hasDiff=${Boolean(firstFile?.diff)} ` +
                            `patchLen=${typeof patchText === 'string' ? patchText.length : 0}`
                        );
                        if (patchText && onEvent) {
                            onEvent({ type: 'toolPatch', text: patchText, sessionId: resolvedSessionId });
                        }
                    }
                    if (parsed.type === 'tool_use' && parsed.part && parsed.part.tool) {
                        const toolName = String(parsed.part.tool);
                        const toolStatus = parsed.part?.state?.status;
                        if (toolStatus === 'completed') {
                            if (['apply_patch', 'edit', 'write'].includes(toolName)) {
                                this.markTurnHasWrites(resolvedSessionId, `tool_use:${toolName}`);
                            } else if (toolName === 'bash') {
                                const command = parsed.part?.state?.input?.command;
                                if (!this.isBashCommandReadOnly(command)) {
                                    this.markTurnHasWrites(resolvedSessionId, 'tool_use:bash');
                                }
                            }
                        }
                    }
                    const files = this.extractFilesFromEvent(parsed);
                    if (files.length && onEvent) {
                        if (this.gitUndoAvailable && this.isSessionUndoEnabled(resolvedSessionId) && resolvedSessionId) {
                            const turnState = this.turnStateBySession.get(resolvedSessionId);
                            const turnKey = turnState?.pendingUserLocalKey || resolvedSessionId;
                            const tmpKey = turnState?.pendingAssistantTmpKey;
                            const assistantId = typeof messageId === 'string' && messageId.startsWith('msg_') ? messageId : undefined;
                            const changeSpecs = this.buildChangeSpecs(files);
                            this.queueTurnChanges(resolvedSessionId, turnKey, tmpKey, assistantId, changeSpecs);
                        }
                        onEvent({ type: 'files', files, sessionId: resolvedSessionId });
                    }
                    if (parsed.type === 'text' && parsed.part && typeof parsed.part.text === 'string') {
                        if (onEvent) {
                            onEvent({ type: 'text', text: parsed.part.text, sessionId: resolvedSessionId, assistantMsgId });
                        }
                    }

                    const diffText = (
                        (parsed.part && (parsed.part.diff || parsed.part.patch || parsed.part.text)) ||
                        parsed.diff || parsed.patch
                    );

                    if (parsed.part && parsed.part.type && ['diff', 'patch', 'file-diff'].includes(parsed.part.type)) {
                        if (diffText && onEvent) {
                            onEvent({ type: 'diff', text: diffText, sessionId: resolvedSessionId });
                        }
                    }
                } catch (error) {
                    if (trimmed.includes('Permission required:')) {
                        if (onEvent) {
                            onEvent({ type: 'permission', text: trimmed });
                        }
                        return;
                    }
                    if (onEvent) {
                        onEvent({ type: 'raw', text: trimmed });
                    }
                }
    }

    private resolveBin(): Promise<string> {
        return this.commandResolver.resolve();
    }

    private buildSpawn(bin: string, args: string[], stdinText?: string): { command: string; args: string[] } {
        return this.commandResolver.buildSpawn(bin, args, stdinText);
    }

    private extractFilesFromEvent(parsed: any): FileSnapshot[] {
        return extractFilesFromEvent(parsed, (message) => this.logUiDebug(message));
    }

    private extractFilesFromToolPart(part: any): FileSnapshot[] {
        return extractFilesFromToolPart(part, (message) => this.logUiDebug(message));
    }

    private extractDeletedPathsFromCommand(command: unknown, cwd: string | undefined): string[] {
        return extractDeletedPathsFromCommand(command, cwd, (message) => this.logUiDebug(message));
    }

    private extractWrittenPathsFromBashCommand(command: unknown, cwd: string | undefined): string[] {
        return extractWrittenPathsFromBashCommand(command, cwd);
    }

    private normalizeIncomingFileSnapshots(files: any[]): FileSnapshot[] {
        return normalizeIncomingFileSnapshots(files);
    }

    private extractPatchText(raw: any): string | undefined {
        return extractPatchText(raw);
    }

    private buildChangeSpecs(files: FileSnapshot[]): FileChangeSpec[] {
        return buildChangeSpecs(files);
    }

    private mergeChangeSpecs(changes: FileChangeSpec[]): FileChangeSpec[] {
        return mergeChangeSpecs(changes);
    }

    private queueTurnChanges(
        sessionId: string,
        turnKey: string,
        tmpKey: string | undefined,
        assistantMsgId: string | undefined,
        changeSpecs: FileChangeSpec[]
    ): void {
        if (!sessionId || !turnKey || !changeSpecs.length) return;
        if (!this.turnStateBySession.has(sessionId)) {
            this.appendPostFinalWatchChanges(sessionId, turnKey, assistantMsgId, changeSpecs);
            return;
        }
        this.markTurnHasWrites(sessionId, 'file-change');
        this.pendingTurnChangesBySession.queue({
            sessionId,
            turnKey,
            tmpKey,
            assistantMsgId,
            changes: changeSpecs,
        });
        // this.logUiDebug(`[DBG_TURN_QUEUE] session=${sessionId} turnKey=${turnKey} added=${changeSpecs.length} total=${next.changes.length}`);
    }

    // Canonical live ingestion path for subagent->parent change tracking.
    // Replay (`source='resync'`) must never feed parent pending changes.
    private mirrorChangesToParentSession(subagentSessionId: string, changeSpecs: FileChangeSpec[], source: EventSource = 'sse'): void {
        if(this.nativeBackend)return; // Native child provenance is settled by original prompt, never the live parent turn.
        if (!subagentSessionId || !changeSpecs.length) return;
        if (source === 'resync') return;
        const parentSessionId = this.subagentToParentSessionMap.get(subagentSessionId);
        if (!parentSessionId) return;
        const replayKey = `${parentSessionId}::${subagentSessionId}`;
        const seen = this.replayMirroredChangeIdsBySession.get(replayKey) || new Set<string>();
        const fingerprint = changeSpecs
            .map((spec) => {
                if (spec.type === 'multi') {
                    return spec.items
                        .map((item) => {
                            if ('path' in item) return `${item.type}:${item.path}`;
                            if ('oldPath' in item && 'newPath' in item) return `${item.type}:${item.oldPath}->${item.newPath}`;
                            return `${item.type}:unknown`;
                        })
                        .join(',');
                }
                if (spec.type === 'rename') return `${spec.type}:${spec.oldPath}->${spec.newPath}`;
                return `${spec.type}:${spec.path}`;
            })
            .sort()
            .join('|');
        if (seen.has(fingerprint)) {
            return;
        }
        seen.add(fingerprint);
        if (seen.size > 2000) {
            seen.clear();
            seen.add(fingerprint);
        }
        this.replayMirroredChangeIdsBySession.set(replayKey, seen);
        const parentState = this.turnStateBySession.get(parentSessionId);
        const turnKey = parentState?.pendingUserLocalKey || parentSessionId;
        const tmpKey = parentState?.pendingAssistantTmpKey;
        const assistantId = parentState?.assistantMsgId || parentState?.lastResolvedAssistantMsgId;
        this.markTurnHasWrites(parentSessionId, 'subagent-file-change');
        this.queueTurnChanges(parentSessionId, turnKey, tmpKey, assistantId, changeSpecs);
        this.logUiDebug(`subagent.queue.mirror | subagent=${subagentSessionId} parent=${parentSessionId} specs=${changeSpecs.length}`);
    }

    // UI-driven helper for live subagent file events (SidebarProvider). Replay should not invoke this path.
    public queueSubagentChanges(mainSessionId: string, files: any[]): void {
        if(this.nativeBackend)return;
        if (!mainSessionId || !files?.length) return;
        const normalizedFiles = this.normalizeIncomingFileSnapshots(files);
        const changeSpecs = this.buildChangeSpecs(normalizedFiles);
        this.logUiDebug(`subagent.queue.normalize | sessionId=${mainSessionId} raw=${files.length} normalized=${normalizedFiles.length} specs=${changeSpecs.length}`);
        if (!changeSpecs.length) return;
        const state = this.turnStateBySession.get(mainSessionId);
        const turnKey = state?.pendingUserLocalKey || mainSessionId;
        const tmpKey = state?.pendingAssistantTmpKey;
        const assistantId = state?.assistantMsgId || state?.lastResolvedAssistantMsgId;
        this.queueTurnChanges(mainSessionId, turnKey, tmpKey, assistantId, changeSpecs);
    }

    private async setSessionBaseCommit(sessionId: string, turnKey: string, baseCommit: string, reason: string): Promise<boolean> {
        if (!this.gitUndo) return false;
        try {
            const repo = await this.gitUndo['repoManager'].resolveRepo(sessionId, turnKey || sessionId);
            const map = await this.gitUndo['mapStore'].loadSessionMap(sessionId, repo.repoId);
            await this.gitUndo['mapStore'].saveSessionMap(sessionId, {
                ...map,
                currentBaseCommit: baseCommit
            });
            this.logUiDebug(`[EXT][COMMIT_BASE] update | sessionId=${sessionId} | base=${baseCommit} | reason=${reason}`);
            return true;
        } catch (error) {
            this.logUiDebug(`[EXT][COMMIT_BASE] update.fail | sessionId=${sessionId} | base=${baseCommit} | reason=${reason} | err=${String(error)}`);
            return false;
        }
    }

    public async updateSessionBaseCommitAfterBind(sessionId: string, msgToCommit: string): Promise<boolean> {
        if (!sessionId || !msgToCommit) {
            this.logUiDebug(`[EXT][COMMIT_BASE] update.skip | sessionId=${sessionId || 'null'} | msgToCommit=${msgToCommit || 'null'} | reason=missing-input`);
            return false;
        }
        return this.setSessionBaseCommit(sessionId, sessionId, msgToCommit, 'commit-bind-success');
    }

    public async bindCommitToMessageIds(sessionId: string, input: {
        messageIds: string[];
        commitHash: string;
        baseCommit?: string;
        reason?: string;
    }): Promise<{ ok: boolean; boundIds: string[] }> {
        const boundIds = Array.from(new Set((Array.isArray(input?.messageIds) ? input.messageIds : [])
            .filter((id): id is string => typeof id === 'string' && id.startsWith('msg_'))));
        if (!sessionId || !input?.commitHash || !boundIds.length || !this.gitUndo) {
            this.logUiDebug(`[EXT][COMMIT_BIND_TOPOLOGY] skip | sessionId=${sessionId || 'null'} | reason=${input?.reason || 'missing-input'} | ids=${boundIds.join(',') || 'none'} | commit=${input?.commitHash || 'null'} | base=${input?.baseCommit || 'null'}`);
            return { ok: false, boundIds };
        }
        try {
            const repo = await this.gitUndo['repoManager'].resolveRepo(sessionId, sessionId);
            const map = await this.gitUndo['mapStore'].loadSessionMap(sessionId, repo.repoId);
            const updated = this.gitUndo['mapStore'].bindMessageIdsToCommit(map, boundIds, input.commitHash, input.baseCommit);
            await this.gitUndo['mapStore'].saveSessionMap(sessionId, updated);
            this.logUiDebug(`[EXT][COMMIT_BIND_TOPOLOGY] bound | sessionId=${sessionId} | reason=${input.reason || 'commit-bind'} | ids=${boundIds.join(',')} | commit=${input.commitHash} | base=${input.baseCommit || 'null'}`);
            return { ok: true, boundIds };
        } catch (error) {
            this.logUiDebug(`[EXT][COMMIT_BIND_TOPOLOGY] fail | sessionId=${sessionId} | reason=${input.reason || 'commit-bind'} | ids=${boundIds.join(',') || 'none'} | commit=${input.commitHash} | base=${input.baseCommit || 'null'} | err=${String(error)}`);
            return { ok: false, boundIds };
        }
    }

    private isConcreteAuthoritativePath(value: string): boolean {
        const trimmed = typeof value === 'string' ? value.trim() : '';
        if (!trimmed) return false;
        if (trimmed.startsWith('-')) return false;
        if (/[\r\n]/.test(trimmed)) return false;
        if (/[*?]/.test(trimmed)) return false;
        if (/[|;&<>`'"]/.test(trimmed)) return false;
        return true;
    }

    private parseStatusPorcelainPath(line: string): string | undefined {
        const raw = line.slice(3).trim();
        if (!raw) return undefined;
        const renameArrow = ' -> ';
        const renameIndex = raw.indexOf(renameArrow);
        const selected = renameIndex >= 0 ? raw.slice(renameIndex + renameArrow.length) : raw;
        return selected.replace(/^"|"$/g, '').replace(/\\/g, '/');
    }

    private normalizeConcreteAuthoritativeFiles(authoritativeFiles: string[]): { normalized: string[]; rejectedCount: number } {
        const concreteInputs = authoritativeFiles.filter((file) => this.isConcreteAuthoritativePath(file));
        const normalized = normalizeTouchedFiles(this.workspaceRoot, concreteInputs).sort();
        const rejectedCount = authoritativeFiles.length - normalized.length;
        return { normalized, rejectedCount };
    }

    private async buildValidatedAuthoritativeChangeSpecs(sessionId: string, turnKey: string, authoritativeFiles: string[]): Promise<FileChangeSpec[]> {
        const { normalized, rejectedCount } = this.normalizeConcreteAuthoritativeFiles(authoritativeFiles);
        if (rejectedCount > 0) {
            this.logUiDebug(`[EXT][TURN_COMMIT] auth.paths.reject | sessionId=${sessionId} | rejected=${rejectedCount}`);
        }
        if (!normalized.length || !this.gitUndo) return [];
        const repo = await this.gitUndo['repoManager'].resolveRepo(sessionId, turnKey || sessionId);
        const status = await runGit(repo, ['status', '--porcelain', '-z', '--untracked-files=all'], { paths: normalized });
        const allowed = new Set(normalized);
        const byPath = new Map<string, FileChangeSpec>();
        const nul = status.stdout.includes('\0');
        const records = (status.stdout || '').split(nul ? /\0/ : /\r?\n/);
        for (let index = 0; index < records.length; index++) {
            const line = records[index];
            if (!line.trim()) continue;
            const xy = line.slice(0, 2);
            const statusPath = nul ? line.slice(3) : this.parseStatusPorcelainPath(line);
            if (nul && (xy.includes('R') || xy.includes('C'))) {
                const oldPath = records[++index];
                if (xy.includes('R') && allowed.has(oldPath)) byPath.set(oldPath, {type:'delete', path:oldPath});
            }
            if (!statusPath || !allowed.has(statusPath)) continue;
            if (xy.includes('D')) {
                byPath.set(statusPath, { type: 'delete', path: statusPath });
            } else if (xy === '??' || xy.includes('A')) {
                byPath.set(statusPath, { type: 'create', path: statusPath });
            } else if (xy.trim()) {
                byPath.set(statusPath, { type: 'update', path: statusPath });
            }
        }
        const specs = normalized.map((file) => byPath.get(file)).filter((spec): spec is FileChangeSpec => Boolean(spec));
        this.logUiDebug(`[EXT][TURN_COMMIT] auth.validate | sessionId=${sessionId} | input=${authoritativeFiles.length} | normalized=${normalized.length} | delta=${specs.length}`);
        return specs;
    }

    public async commitPendingTurnChanges(sessionId: string, options: CommitPendingTurnChangesOptions = {}): Promise<CommitPendingTurnChangesResult> {
        if (!sessionId) {
            return { status: 'skipped', reason: 'missing-session-id' };
        }
        this.logUiDebug(`[EXT][TURN_COMMIT] start | sessionId=${sessionId}`);
        if (!this.gitUndoAvailable || !this.gitUndo) {
            const result: CommitPendingTurnChangesResult = { status: 'skipped', reason: 'git-undo-unavailable' };
            this.logUiDebug(`[EXT][TURN_COMMIT] result | sessionId=${sessionId} | status=${result.status} | reason=${result.reason}`);
            return result;
        }
        if (!this.isSessionUndoEnabled(sessionId)) {
            const result: CommitPendingTurnChangesResult = { status: 'skipped', reason: 'session-undo-disabled' };
            this.logUiDebug(`[EXT][TURN_COMMIT] result | sessionId=${sessionId} | status=${result.status} | reason=${result.reason}`);
            return result;
        }
        const pending = this.pendingTurnChangesBySession.get(sessionId);
        const hasPendingTurnChanges = Boolean(pending?.changes?.length);
        const authoritativeFiles = Array.isArray(options.authoritativeFiles) ? options.authoritativeFiles : undefined;
        const normalizedAuthoritativeFiles = authoritativeFiles
            ? this.normalizeConcreteAuthoritativeFiles(authoritativeFiles).normalized
            : [];
        const hasAuthoritativeFiles = normalizedAuthoritativeFiles.length > 0;
        if (!hasPendingTurnChanges && !hasAuthoritativeFiles) {
            const result: CommitPendingTurnChangesResult = { status: 'noop', reason: 'no-pending-turn-changes' };
            this.logUiDebug(`[EXT][TURN_COMMIT] result | sessionId=${sessionId} | status=${result.status} | reason=${result.reason}`);
            return result;
        }
        const state = this.turnStateBySession.get(sessionId);
        const turnKey = pending?.turnKey || state?.pendingUserLocalKey || sessionId;
        const tmpKey = state?.pendingAssistantTmpKey || pending?.tmpKey;
        const assistantMsgId = state?.assistantMsgId || state?.lastResolvedAssistantMsgId || pending?.lastAssistantMsgId;
        const messageIndex = assistantMsgId ? this.getMessageIndex(assistantMsgId, sessionId) : undefined;
        const merged = hasAuthoritativeFiles
            ? await this.buildValidatedAuthoritativeChangeSpecs(sessionId, turnKey, normalizedAuthoritativeFiles)
            : this.mergeChangeSpecs(pending?.changes || []);
        if (hasAuthoritativeFiles) {
            this.logUiDebug(`[EXT][TURN_COMMIT] auth.only | sessionId=${sessionId} | pendingSpecs=${pending?.changes?.length || 0} | commitSpecs=${merged.length}`);
        }
        if (!merged.length) {
            const result: CommitPendingTurnChangesResult = {
                status: 'noop',
                reason: hasAuthoritativeFiles ? 'no-authoritative-git-delta' : 'no-pending-turn-changes'
            };
            this.logUiDebug(`[EXT][TURN_COMMIT] result | sessionId=${sessionId} | status=${result.status} | reason=${result.reason}`);
            this.pendingTurnChangesBySession.delete(sessionId);
            return result;
        }
        // this.logUiDebug(`[DBG_TURN_COMMIT] session=${sessionId} turnKey=${turnKey} changes=${merged.length} assistantMsgId=${assistantMsgId || 'null'}`);
        let msgToBaseCommit: string | undefined;
        try {
            try {
                const repo = await this.gitUndo['repoManager'].resolveRepo(sessionId, turnKey || sessionId);
                const map = await this.gitUndo['mapStore'].loadSessionMap(sessionId, repo.repoId);
                msgToBaseCommit = map.currentBaseCommit || map.headCommit;
                if (msgToBaseCommit) {
                    this.lastTurnCommitBaseBySession.set(sessionId, msgToBaseCommit);
                }
                this.logUiDebug(`[EXT][TURN_COMMIT] old-base | sessionId=${sessionId} | msgToBaseCommit=${msgToBaseCommit || 'null'}`);
            } catch (error) {
                const result: CommitPendingTurnChangesResult = { status: 'failed', reason: `old-base-read-failed:${String(error)}` };
                this.logUiDebug(`[EXT][TURN_COMMIT] result | sessionId=${sessionId} | status=${result.status} | reason=${result.reason}`);
                return result;
            }
            if (!msgToBaseCommit) {
                const result: CommitPendingTurnChangesResult = { status: 'failed', reason: 'old-session-base-unavailable' };
                this.logUiDebug(`[EXT][TURN_COMMIT] result | sessionId=${sessionId} | status=${result.status} | reason=${result.reason}`);
                return result;
            }
            const commitResult = await this.gitUndo.commitFileChanges(
                sessionId,
                turnKey,
                tmpKey,
                assistantMsgId,
                merged,
                messageIndex
            );
            if (!commitResult.commitHash) {
                const status: CommitPendingTurnChangesResult['status'] = commitResult.touchedFiles.length ? 'noop' : 'skipped';
                if (status === 'noop' && tmpKey) {
                    const currentState = this.turnStateBySession.get(sessionId);
                    if (currentState?.pendingAssistantTmpKey === tmpKey) {
                        currentState.noCommitTerminalTmpKey = tmpKey;
                    }
                }
                const result: CommitPendingTurnChangesResult = {
                    status,
                    msgToBaseCommit,
                    reason: commitResult.touchedFiles.length ? 'no-commit-produced' : 'no-touched-files-or-baseline-not-ready',
                    touchedFiles: commitResult.touchedFiles
                };
                this.logUiDebug(`[EXT][TURN_COMMIT] result | sessionId=${sessionId} | status=${result.status} | reason=${result.reason} | msgToBaseCommit=${msgToBaseCommit} | touchedFiles=${commitResult.touchedFiles.length}`);
                return result;
            }
            await this.setSessionBaseCommit(sessionId, turnKey, msgToBaseCommit, 'awaiting-commit-bind');
            const result: CommitPendingTurnChangesResult = {
                status: 'committed',
                msgToBaseCommit,
                msgToCommit: commitResult.commitHash,
                touchedFiles: commitResult.touchedFiles
            };
            this.logUiDebug(`[EXT][TURN_COMMIT] result | sessionId=${sessionId} | status=${result.status} | msgToBaseCommit=${msgToBaseCommit} | msgToCommit=${commitResult.commitHash} | touchedFiles=${commitResult.touchedFiles.length}`);
            return result;
        } catch (error) {
            this.logUiDebug(`[EXT][TURN_COMMIT] result | sessionId=${sessionId} | status=failed | reason=${String(error)} | msgToBaseCommit=${msgToBaseCommit || 'null'}`);
            return { status: 'failed', msgToBaseCommit, reason: String(error) };
        } finally {
            this.pendingTurnChangesBySession.delete(sessionId);
        }
    }

    public getLastTurnCommitBase(sessionId: string): string | undefined {
        return this.lastTurnCommitBaseBySession.get(sessionId);
    }

    public async revertPendingTurnChangesToCurrentBase(sessionId: string): Promise<void> {
        if (!sessionId) return;
        if (!this.gitUndoAvailable || !this.gitUndo) return;
        if (!this.isSessionUndoEnabled(sessionId)) return;
        const pending = this.pendingTurnChangesBySession.get(sessionId);
        if (!pending?.changes?.length) return;
        const workspaceRoot = this.workspaceRoot;
        const rawPaths: string[] = [];
        for (const change of this.mergeChangeSpecs(pending.changes)) {
            if (change.type === 'rename') {
                rawPaths.push(change.oldPath, change.newPath);
            } else if ('path' in change) {
                rawPaths.push(change.path);
            }
        }
        const fileSet = normalizeTouchedFiles(workspaceRoot, rawPaths);
        if (!fileSet.length) return;
        const repo = await this.gitUndo['repoManager'].resolveRepo(sessionId, pending.turnKey || sessionId);
        const map = await this.gitUndo['mapStore'].loadSessionMap(sessionId, repo.repoId);
        const restoreCommit = map.currentBaseCommit;
        if (!restoreCommit) return;
        await this.gitUndo.forceRestore(sessionId, restoreCommit, fileSet);
    }

    private getScopedMessageIndexMap(sessionId?: string): Map<string, number> {
        if (!sessionId) return this.messageIndexById;
        let map = this.messageIndexByIdBySession.get(sessionId);
        if (!map) {
            map = new Map<string, number>();
            this.messageIndexByIdBySession.set(sessionId, map);
        }
        return map;
    }

    private getScopedMessageOrder(sessionId?: string): string[] {
        if (!sessionId) return this.messageOrder;
        let order = this.messageOrderBySession.get(sessionId);
        if (!order) {
            order = [];
            this.messageOrderBySession.set(sessionId, order);
        }
        return order;
    }

    private getReadonlyMessageIndexMap(sessionId?: string): Map<string, number> {
        return sessionId ? (this.messageIndexByIdBySession.get(sessionId) || new Map<string, number>()) : this.messageIndexById;
    }

    private getReadonlyMessageOrder(sessionId?: string): string[] {
        return sessionId ? (this.messageOrderBySession.get(sessionId) || []) : this.messageOrder;
    }

    private registerMessageId(messageId: string, sessionId?: string): number {
        if (!messageId || (!messageId.startsWith('msg_') && !messageId.startsWith('local-'))) {
            return this.getReadonlyMessageIndexMap(sessionId).get(messageId) ?? this.messageIndexById.get(messageId) ?? -1;
        }
        const scopedMap = this.getScopedMessageIndexMap(sessionId);
        const scopedOrder = this.getScopedMessageOrder(sessionId);
        const existing = scopedMap.get(messageId);
        if (existing !== undefined) return existing;
        const index = scopedOrder.length;
        scopedMap.set(messageId, index);
        scopedOrder.push(messageId);
        if (!this.messageIndexById.has(messageId)) {
            this.messageIndexById.set(messageId, this.nextMessageIndex++);
            this.messageOrder.push(messageId);
        }
        return index;
    }

    public registerMessage(messageId: string, sessionId?: string): number {
        return this.registerMessageId(messageId, sessionId);
    }

    public async getCommitHashesForMessageIds(sessionId: string, messageIds: string[]): Promise<string[]> {
        if (!sessionId || !this.gitUndoAvailable || !this.gitUndo) return [];
        const ids = Array.isArray(messageIds)
            ? messageIds.filter((id) => typeof id === 'string' && id.startsWith('msg_'))
            : [];
        if (!ids.length) return [];
        const repo = await this.gitUndo['repoManager'].resolveRepo(sessionId, sessionId);
        const map = await this.gitUndo['mapStore'].loadSessionMap(sessionId, repo.repoId);
        const commits = ids.map((id) => map.msgToCommit[id]).filter((commit): commit is string => Boolean(commit));
        return Array.from(new Set(commits));
    }

    public getMessageIndex(messageId: string, sessionId?: string): number | undefined {
        return this.getReadonlyMessageIndexMap(sessionId).get(messageId) ?? (!sessionId ? undefined : this.messageIndexById.get(messageId));
    }

    public getMessageIndexMap(sessionId?: string): Array<{ messageId: string; messageIndex: number }> {
        return Array.from(this.getReadonlyMessageIndexMap(sessionId).entries())
            .filter(([messageId]) => messageId.startsWith('msg_'))
            .map(([messageId, messageIndex]) => ({
                messageId,
                messageIndex
            }));
    }

    public getUndoRangeForAnchor(startMessageId: string, sessionId?: string): { startIndex: number; endIndex: number } | undefined {
        const indexMap = this.getReadonlyMessageIndexMap(sessionId);
        const order = this.getReadonlyMessageOrder(sessionId);
        const startIndex = indexMap.get(startMessageId);
        if (typeof startIndex !== 'number') return undefined;
        const tailIndex = order.length ? order.length - 1 : startIndex;
        let effectiveEndIndex = tailIndex;
        const prevSeg = sessionId ? this.revertedSegmentBySession.get(sessionId) : undefined;
        const hasActivePrev = Boolean(prevSeg && prevSeg.isActive && !prevSeg.discarded);
        if (hasActivePrev && prevSeg) {
            const prevStartIndex = typeof prevSeg.startMessageIndex === 'number'
                ? prevSeg.startMessageIndex
                : indexMap.get(prevSeg.startMessageId);
            if (typeof prevStartIndex === 'number') {
                effectiveEndIndex = Math.min(effectiveEndIndex, prevStartIndex - 1);
            }
        }
        return { startIndex, endIndex: effectiveEndIndex };
    }

    public createInternalMessageId(role: 'user' | 'assistant', sessionId?: string): string {
        const session = sessionId || 'local';
        const seq = this.internalMessageSeq++;
        return `internal:${role}:${session}:${seq}`;
    }

    private rememberSessionMessageAlias(sessionId: string, existingId: string, newId: string): void {
        if (!sessionId) return;
        const existingIsLocal = existingId.startsWith('local-');
        const newIsLocal = newId.startsWith('local-');
        const existingIsServer = existingId.startsWith('msg_');
        const newIsServer = newId.startsWith('msg_');
        if (!((existingIsLocal && newIsServer) || (existingIsServer && newIsLocal))) return;
        let aliasMap = this.messageIdAliasBySession.get(sessionId);
        if (!aliasMap) {
            aliasMap = new Map<string, string>();
            this.messageIdAliasBySession.set(sessionId, aliasMap);
        }
        aliasMap.set(existingId, newId);
        aliasMap.set(newId, existingId);
    }

    public aliasMessageId(existingId: string, newId: string): void {
        const aliasIn = (indexMap: Map<string, number>, order: string[], sessionId?: string) => {
            const existingIndex = indexMap.get(existingId);
            if (existingIndex === undefined || indexMap.has(newId)) return;
            indexMap.set(newId, existingIndex);
            const orderIndex = order.indexOf(existingId);
            if (orderIndex !== -1) order[orderIndex] = newId;
            indexMap.delete(existingId);
            if (sessionId) this.rememberSessionMessageAlias(sessionId, existingId, newId);
        };
        aliasIn(this.messageIndexById, this.messageOrder);
        for (const [sessionId, indexMap] of this.messageIndexByIdBySession.entries()) {
            aliasIn(indexMap, this.messageOrderBySession.get(sessionId) || [], sessionId);
        }
    }

    public upgradeMessageId(localKey: string, serverMsgId: string): boolean {
        let upgraded = false;
        const upgradeIn = (indexMap: Map<string, number>, order: string[]) => {
            const existingIndex = indexMap.get(localKey);
            if (existingIndex === undefined || indexMap.has(serverMsgId)) return;
            indexMap.set(serverMsgId, existingIndex);
            const orderIndex = order.indexOf(localKey);
            if (orderIndex !== -1) order[orderIndex] = serverMsgId;
            indexMap.delete(localKey);
            upgraded = true;
        };
        upgradeIn(this.messageIndexById, this.messageOrder);
        for (const [sessionId, indexMap] of this.messageIndexByIdBySession.entries()) {
            upgradeIn(indexMap, this.messageOrderBySession.get(sessionId) || []);
        }
        return upgraded;
    }

    private hashText(text: string): string {
        return crypto.createHash('sha1').update(text).digest('hex');
    }

    private normalizeText(text: string): string {
        return text.replace(/\r\n/g, '\n');
    }


    private resolveWorkspaceRoot(): string {
        const workspaceFolder = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0
            ? vscode.workspace.workspaceFolders[0].uri.fsPath
            : process.cwd();
        return workspaceFolder;
    }


    private getMessageIdsInRange(startIndex: number, endIndex: number, sessionId?: string): string[] {
        const indexMap = this.getReadonlyMessageIndexMap(sessionId);
        const order = this.getReadonlyMessageOrder(sessionId);
        return order.filter((id) => {
            if (typeof id !== 'string' || !id.startsWith('msg_')) return false;
            const index = indexMap.get(id);
            return typeof index === 'number' && index >= startIndex && index <= endIndex;
        });
    }

    private orderedUnionMessageIds(currentIds: string[], previousIds: string[], sessionId?: string): string[] {
        const indexMap = this.getReadonlyMessageIndexMap(sessionId);
        const merged = new Set<string>();
        for (const id of currentIds) {
            if (typeof id === 'string' && id.startsWith('msg_')) merged.add(id);
        }
        for (const id of previousIds) {
            if (typeof id === 'string' && id.startsWith('msg_')) merged.add(id);
        }
        return Array.from(merged).sort((a, b) => {
            const ai = indexMap.get(a);
            const bi = indexMap.get(b);
            const av = typeof ai === 'number' ? ai : Number.MAX_SAFE_INTEGER;
            const bv = typeof bi === 'number' ? bi : Number.MAX_SAFE_INTEGER;
            return av - bv;
        });
    }

    public getRevertedSegment(sessionId: string): RevertedSegment | undefined {
        return sessionId ? this.revertedSegmentBySession.get(sessionId) : undefined;
    }

    public setRevertedSegment(sessionId: string, segment: RevertedSegment | undefined): void {
        if (!sessionId) return;
        if (segment) {
            this.revertedSegmentBySession.set(sessionId, segment);
        } else {
            this.revertedSegmentBySession.delete(sessionId);
        }
    }

    private isValidActiveRevertedSegmentForUndo(prevSeg: RevertedSegment | undefined, startIndex: number, sessionId?: string): prevSeg is RevertedSegment {
        const indexMap = this.getReadonlyMessageIndexMap(sessionId);
        if (!prevSeg || !prevSeg.isActive || prevSeg.discarded) return false;
        const memberMsgIds = Array.isArray(prevSeg.messageIds)
            ? prevSeg.messageIds.filter((id) => typeof id === 'string' && id.startsWith('msg_'))
            : [];
        if (!memberMsgIds.length) return false;
        const prevStartIndex = typeof prevSeg.startMessageIndex === 'number'
            ? prevSeg.startMessageIndex
            : indexMap.get(prevSeg.startMessageId);
        if (typeof prevStartIndex !== 'number') return false;
        if (prevStartIndex <= startIndex) return false;
        return memberMsgIds.every((id) => typeof indexMap.get(id) === 'number');
    }

    private resolveOperationOrderFallback(startMessageId: string, options?: { visibleMessageIds?: string[]; forwardMessageIdsFromAnchor?: string[] }): string[] {
        const sanitize = (ids: unknown): string[] => Array.isArray(ids)
            ? ids.filter((id): id is string => typeof id === 'string' && id.startsWith('msg_'))
            : [];
        const forward = sanitize(options?.forwardMessageIdsFromAnchor);
        if (forward.length && forward[0] === startMessageId) return Array.from(new Set(forward));
        const visible = sanitize(options?.visibleMessageIds);
        const anchorIndex = visible.indexOf(startMessageId);
        if (anchorIndex >= 0) return Array.from(new Set(visible.slice(anchorIndex)));
        return [];
    }

    /** Persisted historical fences are not a liveness signal for other prompt ranges. */
    private async withIdleUndoWorkspace<T>(work:()=>Promise<T>, operation = 'Undo'):Promise<T>{
        const binding=this.protocolBinding;if(!binding?.native)return work();
        const backend=binding.native,gate=this.getWorkspaceMutationGate(),revision=gate.revision;
        const key=(value:string)=>{const p=value.replace(/\\/g,'/').replace(/\/+$/,'');return /^[a-z]:/i.test(p)?p.toLowerCase():p;};
        const active=Object.keys(await backend.controls.active());if(active.length>128)throw Error(`Workspace activity cannot be verified. ${operation} was not applied.`);
        for(const id of active){
            const row=await backend.sessions.getSession(id),directory=row.location.directory;
            if(typeof directory!=='string')throw Error(`Workspace activity cannot be verified. ${operation} was not applied.`);
            if(key(directory)===key(backend.transport.connection.directory))throw Error(`OpenCode is still running a task in this workspace. ${operation} was not applied.`);
        }
        if(binding!==this.protocolBinding||!binding.isCurrent())throw Error(`OpenCode connection changed. ${operation} was not applied.`);
        const result=await gate.commit(revision,async()=>{
            if(binding!==this.protocolBinding||!binding.isCurrent())throw Error(`OpenCode connection changed. ${operation} was not applied.`);
            return work();
        });
        if(result===undefined)throw Error(`A new prompt was admitted. ${operation} was not applied.`);
        return result;
    }

    public async undoFromMessage(startMessageId: string, options: { sessionId: string; force?: boolean; excludedMessageIds?: string[]; visibleMessageIds?: string[]; forwardMessageIdsFromAnchor?: string[] }): Promise<{ conflicts: ConflictDetail[]; touchedFiles: string[]; applied: boolean; reason?: string }> {
        const force = options?.force === true;
        const excludedMessageIds = new Set(
            Array.isArray(options?.excludedMessageIds)
                ? options!.excludedMessageIds.filter((id) => typeof id === 'string' && id.startsWith('msg_'))
                : []
        );
        const explicitSessionId = typeof options.sessionId === 'string' && options.sessionId.trim()
            ? options.sessionId.trim()
            : undefined;
        if (!explicitSessionId) {
            throw new Error('Missing session ID for undo.');
        }
        const sessionId = explicitSessionId;
        const sessionOrder = this.getReadonlyMessageOrder(explicitSessionId);
        const sessionIndexMap = this.getReadonlyMessageIndexMap(explicitSessionId);
        const fallbackOrder = this.resolveOperationOrderFallback(startMessageId, options);
        const hasSessionCache = Boolean(explicitSessionId && sessionOrder.length && sessionIndexMap.size);
        const cacheStartIndex = sessionIndexMap.get(startMessageId);
        const useFallbackOrder = explicitSessionId && cacheStartIndex === undefined && fallbackOrder.length > 0;
        const orderSource = cacheStartIndex !== undefined ? 'session-cache' : useFallbackOrder ? 'webview-visible' : 'missing';
        const activeOrder = useFallbackOrder ? fallbackOrder : explicitSessionId ? sessionOrder : this.messageOrder;
        const activeIndexMap = useFallbackOrder
            ? new Map(fallbackOrder.map((id, index) => [id, index] as [string, number]))
            : explicitSessionId ? sessionIndexMap : this.messageIndexById;
        const startIndex = activeIndexMap.get(startMessageId);
        this.logUiDebug(`EXT: undo.enter | startMessageId | ${startMessageId || 'null'} | force | ${String(force)} | hasSession | ${String(Boolean(sessionId))} | explicitSession | ${explicitSessionId || 'null'} | currentSession | ${this.currentSessionId || 'null'} | messageOrderLen | ${activeOrder.length} | undo.order.source=${orderSource}`);
        this.logUiDebug(`EXT: undo.order.source=${orderSource} | sessionId=${explicitSessionId} | cacheOrderLen=${sessionOrder.length} | cacheMapSize=${sessionIndexMap.size} | fallbackOrderLen=${fallbackOrder.length}`);
        if (startIndex === undefined) {
            const reason = !startMessageId?.startsWith('msg_')
                ? 'invalid-anchor-id'
                : !sessionId
                    ? 'missing-session'
                    : hasSessionCache
                        ? 'anchor-not-in-session-cache'
                        : fallbackOrder.length
                            ? 'anchor-not-in-ui-visible-order'
                            : 'missing-session-cache-and-ui-order';
            this.logUiDebug(`EXT: undo.anchor.missing | startMessageId | ${startMessageId || 'null'} | startsWithMsg | ${String(startMessageId?.startsWith('msg_'))} | sessionId | ${sessionId || 'null'} | reason | ${reason} | undo.order.source=${orderSource}`);
            throw new Error('Unknown message for undo.');
        }
        this.logUiDebug(`EXT: undo.anchor.ok | startMessageId | ${startMessageId} | startIndex | ${startIndex} | undo.order.source=${orderSource}`);
        const tailIndex = activeOrder.length ? activeOrder.length - 1 : startIndex;
        let effectiveEndIndex = tailIndex;
        const prevSeg = explicitSessionId ? this.revertedSegmentBySession.get(explicitSessionId) : undefined;
        const hasActivePrev = !useFallbackOrder && this.isValidActiveRevertedSegmentForUndo(prevSeg, startIndex, explicitSessionId);
        let prevStartIndex: number | undefined;
        let prevEndIndex: number | undefined;
        let canMergePrev = false;
        if (hasActivePrev && prevSeg) {
            prevStartIndex = typeof prevSeg.startMessageIndex === 'number'
                ? prevSeg.startMessageIndex
                : activeIndexMap.get(prevSeg.startMessageId);
            prevEndIndex = typeof prevSeg.endMessageIndex === 'number'
                ? prevSeg.endMessageIndex
                : activeIndexMap.get(prevSeg.endMessageId);
            const prevMemberIds = Array.isArray(prevSeg.messageIds)
                ? prevSeg.messageIds.filter((id) => typeof id === 'string' && id.startsWith('msg_'))
                : [];
            const prevHasMembers = prevMemberIds.length > 0;
            const prevStrictlyAfterCurrentStart = typeof prevStartIndex === 'number' && prevStartIndex > startIndex;
            canMergePrev = Boolean(prevHasMembers && prevStrictlyAfterCurrentStart);
            if (!canMergePrev) {
                this.logUiDebug(`EXT: undo.merge.skip | reason=precondition-failed | prevHasMembers=${String(prevHasMembers)} | prevStartIndex=${typeof prevStartIndex === 'number' ? prevStartIndex : 'null'} | startIndex=${startIndex}`);
            }
            if (typeof prevStartIndex === 'number') {
                effectiveEndIndex = Math.min(effectiveEndIndex, prevStartIndex - 1);
            }
        }
        // this.logUiDebug(`EXT: undo.segment.state | hasActivePrev | ${String(hasActivePrev)} | prevStartIndex | ${typeof prevStartIndex === 'number' ? prevStartIndex : 'null'} | prevEndIndex | ${typeof prevEndIndex === 'number' ? prevEndIndex : 'null'} | prevStartId | ${prevSeg?.startMessageId || 'null'} | prevEndId | ${prevSeg?.endMessageId || 'null'}`);
        // this.logUiDebug(`EXT: undo.range | tailIndex | ${tailIndex} | effectiveEndIndex | ${effectiveEndIndex} | startIndex | ${startIndex} | selectedEndIndex | ${effectiveEndIndex}`);
        // OpenCodeClient.outputChannel.appendLine(`[UNDO] startId=${startMessageId} startIndex=${startIndex} endIndex=${effectiveEndIndex}`);
        const touchedFiles: string[] = [];
        if (!sessionId) {
            return { conflicts: [], touchedFiles, applied: false, reason: 'missing-session' };
        }
        if (!this.gitUndoAvailable) {
            this.logUiDebug(`EXT: undo.disabled | reason=git-unavailable`);
            return { conflicts: [], touchedFiles, applied: false, reason: 'git-unavailable' };
        }

        if (effectiveEndIndex < startIndex) {
            this.logUiDebug(`EXT: undo.noop.empty-range.pre | startIndex | ${startIndex} | effectiveEndIndex | ${effectiveEndIndex} | tailIndex | ${tailIndex}`);
        }
        if (effectiveEndIndex < startIndex) {
            this.logUiDebug(`EXT: undo.noop.empty-range.final | startIndex | ${startIndex} | effectiveEndIndex | ${effectiveEndIndex}`);
            return { conflicts: [], touchedFiles: [], applied: true, reason: 'empty-range' };
        }

        const messageIds = (useFallbackOrder
            ? activeOrder.filter((id) => {
                const index = activeIndexMap.get(id);
                return typeof index === 'number' && index >= startIndex && index <= effectiveEndIndex;
            })
            : this.getMessageIdsInRange(startIndex, effectiveEndIndex, explicitSessionId))
            .filter((id) => !excludedMessageIds.has(id));
        if (!messageIds.length && excludedMessageIds.size) return {conflicts:[],touchedFiles:[],applied:false,reason:'already-reverted-range'};
        const firstMsgId = messageIds[0] || 'null';
        const lastMsgId = messageIds.length ? messageIds[messageIds.length - 1] : 'null';
        // this.logUiDebug(`EXT: undo.messageIds | count | ${messageIds.length} | first | ${firstMsgId} | last | ${lastMsgId}`);
        // this.logUiDebug(`EXT: undo.messageIds.full | ids | ${JSON.stringify(messageIds)}`);
        // OpenCodeClient.outputChannel.appendLine(`[UNDO] messageIdsInRange=${messageIds.length}`);

        if (this.gitUndoAvailable && this.gitUndo) {
            const result = await this.withIdleUndoWorkspace(()=>this.gitUndo!.undoFromMessage(sessionId, startMessageId, messageIds, force));
            if (result.conflicts.length) {
                const conflicts = result.conflicts.map((conflict) => ({
                    path: conflict.path,
                    expectedExists: conflict.expectedExists !== undefined ? conflict.expectedExists : true,
                    currentExists: conflict.currentExists !== undefined ? conflict.currentExists : true,
                    diffText: conflict.diffText || ''
                }));
                return { conflicts, touchedFiles, applied: false, reason: result.reason || 'conflict' };
            }

            if (!result.applied) {
                return { conflicts: [], touchedFiles: result.touchedFiles, applied: false, reason: result.reason };
            }
            let mergedEndId = messageIds.length ? messageIds[messageIds.length - 1] : startMessageId;
            let mergedStartCommits = result.startCommits || (result.startCommit ? [result.startCommit] : []);
            if (canMergePrev && prevSeg) {
                if (Array.isArray(prevSeg.startCommits) && prevSeg.startCommits.length) {
                    mergedStartCommits = [...mergedStartCommits, ...prevSeg.startCommits];
                } else if (prevSeg.startCommit) {
                    mergedStartCommits.push(prevSeg.startCommit);
                }
            }
            if (mergedStartCommits.length > 1) {
                mergedStartCommits = Array.from(new Set(mergedStartCommits));
            }
            const mergedMessageIds = canMergePrev && prevSeg
                ? this.orderedUnionMessageIds(messageIds, Array.isArray(prevSeg.messageIds) ? prevSeg.messageIds : [], explicitSessionId)
                : messageIds;
            if (mergedMessageIds.length) {
                mergedEndId = mergedMessageIds[mergedMessageIds.length - 1];
            }
            const mergedEndIndex = activeIndexMap.get(mergedEndId) ?? effectiveEndIndex;

            if (!explicitSessionId) {
                return { conflicts: [], touchedFiles, applied: false, reason: 'missing-session' };
            }
            this.revertedSegmentBySession.set(explicitSessionId, {
                isActive: true,
                discarded: false,
                startMessageId,
                startMessageIndex: startIndex,
                endMessageId: mergedEndId || startMessageId,
                endMessageIndex: mergedEndIndex,
                opIds: [],
                collapsed: true,
                conflicts: [],
                messageIds: mergedMessageIds,
                startCommit: result.startCommit,
                startCommits: mergedStartCommits,
                restoreCommit: result.restoreCommit,
                undoTargetCommit: result.undoTargetCommit,
                fileSet: result.fileSet
            });
            this.logUiDebug(`EXT: undo.segment.merged | startIndex | ${startIndex} | endIndex | ${mergedEndIndex} | startId | ${startMessageId} | endId | ${mergedEndId} | messageIds | ${mergedMessageIds.length}`);
            return { conflicts: [], touchedFiles: result.touchedFiles, applied: result.applied, reason: result.reason };
        }
        return { conflicts: [], touchedFiles, applied: false, reason: 'git-undo-unavailable' };
    }

    public async restoreAll(options?: { force?: boolean; sessionId?: string }): Promise<{ conflicts: ConflictDetail[]; touchedFiles: string[]; applied: boolean }> {
        const sessionId = typeof options?.sessionId === 'string' && options.sessionId ? options.sessionId : this.currentSessionId;
        if (!sessionId) {
            return { conflicts: [], touchedFiles: [], applied: false };
        }
        const segment = this.revertedSegmentBySession.get(sessionId);
        if (!segment || segment.discarded) {
            throw new Error('No active reverted segment to restore.');
        }
        if (!this.gitUndoAvailable) {
            this.logUiDebug(`EXT: restore.disabled | reason=git-unavailable`);
            return { conflicts: [], touchedFiles: [], applied: false };
        }
        if (this.gitUndoAvailable && this.gitUndo) {
            const canUseSegmentDirect =
                typeof segment.restoreCommit === 'string' &&
                segment.restoreCommit.length > 0 &&
                typeof segment.undoTargetCommit === 'string' &&
                segment.undoTargetCommit.length > 0 &&
                Array.isArray(segment.fileSet) &&
                segment.fileSet.length > 0;
            if (canUseSegmentDirect) {
                const normalizedFileSet = segment.fileSet!.filter((p) => typeof p === 'string' && p.length > 0);
                const gitUndo = this.gitUndo;
                const ownershipCommits = segment.startCommits?.length ? segment.startCommits : segment.startCommit ? [segment.startCommit] : undefined;
                const result = await this.withIdleUndoWorkspace(() => options?.force === true
                    ? gitUndo.forceRestore(sessionId, segment.restoreCommit!, normalizedFileSet, ownershipCommits)
                    : gitUndo.restoreAll(
                        sessionId,
                        segment.restoreCommit!,
                        normalizedFileSet,
                        segment.undoTargetCommit!, ownershipCommits
                    ), 'Restore');
                if (result.conflicts.length) {
                    const conflicts = result.conflicts.map((conflict) => ({
                        path: conflict.path,
                        expectedExists: conflict.expectedExists !== undefined ? conflict.expectedExists : true,
                        currentExists: conflict.currentExists !== undefined ? conflict.currentExists : true,
                        diffText: conflict.diffText || ''
                    }));
                    return { conflicts, touchedFiles: [], applied: false };
                }
                return { conflicts: [], touchedFiles: result.touchedFiles, applied: result.applied };
            }
            const endMsgId = typeof segment.endMessageId === 'string' ? segment.endMessageId : '';
            if (!endMsgId.startsWith('msg_')) {
                return { conflicts: [], touchedFiles: [], applied: false };
            }
            const messageIds = Array.isArray(segment.messageIds)
                ? segment.messageIds.filter((id) => typeof id === 'string' && id.startsWith('msg_'))
                : [];
            const gitUndo = this.gitUndo;
            const result = await this.withIdleUndoWorkspace(() => gitUndo.restoreToMessage(sessionId, endMsgId, messageIds, options?.force === true), 'Restore');
            if (result.conflicts.length) {
                const conflicts = result.conflicts.map((conflict) => ({
                    path: conflict.path,
                    expectedExists: conflict.expectedExists !== undefined ? conflict.expectedExists : true,
                    currentExists: conflict.currentExists !== undefined ? conflict.currentExists : true,
                    diffText: conflict.diffText || ''
                }));
                return { conflicts, touchedFiles: [], applied: false };
            }
            return { conflicts: [], touchedFiles: result.touchedFiles, applied: result.applied };
        }
        return { conflicts: [], touchedFiles: [], applied: false };
    }

    public async restoreFromMessage(
        startMessageId: string,
        endMessageId?: string,
        options?: { force?: boolean; sessionId?: string; messageIds?: string[]; excludedMessageIds?: string[] }
    ): Promise<{ conflicts: ConflictDetail[]; touchedFiles: string[]; applied: boolean }> {
        const sessionId = typeof options?.sessionId === 'string' && options.sessionId ? options.sessionId : this.currentSessionId;
        const touchedFiles: string[] = [];
        if (!sessionId) {
            return { conflicts: [], touchedFiles, applied: false };
        }
        if (!this.gitUndoAvailable || !this.gitUndo) {
            this.logUiDebug(`EXT: restore.disabled | reason=git-unavailable`);
            return { conflicts: [], touchedFiles, applied: false };
        }
        const targetMsgId = typeof endMessageId === 'string' && endMessageId.startsWith('msg_')
            ? endMessageId
            : startMessageId;
        const excludedMessageIds = new Set(
            Array.isArray(options?.excludedMessageIds)
                ? options!.excludedMessageIds.filter((id) => typeof id === 'string' && id.startsWith('msg_'))
                : []
        );
        const messageIds = Array.isArray(options?.messageIds)
            ? options.messageIds.filter((id) => typeof id === 'string' && id.startsWith('msg_'))
            : [];
        const filteredMessageIds = messageIds.filter((id) => !excludedMessageIds.has(id));
        // An outer segment containing only old reverted members has no new files to restore.
        if (messageIds.length && !filteredMessageIds.length) return {conflicts:[],touchedFiles:[],applied:true};
        const restoreTarget = excludedMessageIds.has(targetMsgId) ? filteredMessageIds.at(-1) : targetMsgId;
        if (!restoreTarget) return {conflicts:[],touchedFiles:[],applied:false};
        const gitUndo = this.gitUndo;
        const result = await this.withIdleUndoWorkspace(() => gitUndo.restoreToMessage(sessionId, restoreTarget, filteredMessageIds, options?.force === true), 'Restore');
        if (result.conflicts.length) {
            const conflicts = result.conflicts.map((conflict) => ({
                path: conflict.path,
                expectedExists: conflict.expectedExists !== undefined ? conflict.expectedExists : true,
                currentExists: conflict.currentExists !== undefined ? conflict.currentExists : true,
                diffText: conflict.diffText || ''
            }));
            return { conflicts, touchedFiles, applied: false };
        }
        return { conflicts: [], touchedFiles: result.touchedFiles, applied: result.applied };
    }

    public discardRevertedSegment(sessionId: string): void {
        const segment = this.revertedSegmentBySession.get(sessionId);
        if (!segment?.isActive) return;
        segment.discarded = true;
        segment.isActive = false;
        segment.collapsed = true;
    }

    public setRevertedSegmentCollapsed(sessionId: string, collapsed: boolean): void {
        const segment = this.revertedSegmentBySession.get(sessionId);
        if (!segment) return;
        segment.collapsed = collapsed;
    }

    public removeMessageId(messageId: string): void {
        this.messageIndexById.delete(messageId);
        this.messageOrder = this.messageOrder.filter((id) => id !== messageId);
        for (const [sessionId, indexMap] of this.messageIndexByIdBySession.entries()) {
            if (!indexMap.has(messageId)) continue;
            const order = (this.messageOrderBySession.get(sessionId) || []).filter((id) => id !== messageId);
            this.messageOrderBySession.set(sessionId, order);
            indexMap.clear();
            order.forEach((id, index) => indexMap.set(id, index));
        }
        for (const key of this.nativeTextDeltaLengthsByPart.keys()) {
            if (key.startsWith(messageId + ':')) this.nativeTextDeltaLengthsByPart.delete(key);
        }
        this.assistantTextLengths.delete(messageId);
        this.assistantTextLengthsByPart.delete(messageId);
        for (const key of Array.from(this.assistantTextLengthsByPart.keys())) {
            if (key.startsWith(`${messageId}:`)) {
                this.assistantTextLengthsByPart.delete(key);
            }
        }
        this.assistantTextById.delete(messageId);
        for (const set of this.ignoredSummaryMessageIdsBySession.values()) {
            set.delete(messageId);
        }
    }

    private getAssistantTextLengthPartKey(msgId: string, part: any): string {
        const partId = typeof part?.id === 'string' && part.id.length > 0 ? part.id : '';
        return partId ? `${msgId}:${partId}` : msgId;
    }

    public getAssistantText(msgId: string): string | undefined { return this.assistantTextById.get(msgId); }

    /** Read one canonical record, not the accumulated live presentation or transcript. */
    public async readFinalAssistantText(sessionId: string, messageId: string): Promise<string | undefined> {
        const turn = this.turnStateBySession.get(sessionId), binding = this.protocolBinding;
        try {
            const detail = await this.getSessionMessageDetail(sessionId, messageId);
            if (turn !== this.turnStateBySession.get(sessionId) || binding !== this.protocolBinding
                || binding && !binding.isCurrent()) return undefined;
            if (detail.info?.id !== messageId || detail.info?.sessionID !== sessionId || detail.info?.role !== 'assistant'
                || !Array.isArray(detail.parts)) return undefined;
            const text = detail.parts.filter(part => part?.type === 'text' && typeof part.text === 'string')
                .map(part => part.text as string).join('');
            // Replace accumulated stream text with the verified final record so
            // display and snapshot persistence use the same canonical text.
            this.assistantTextById.set(messageId, text);
            return text;
        } catch {
            this.logUiDebug(`[EXT][FINAL_TEXT] unavailable | sessionId=${sessionId} | messageId=${messageId}`);
            return undefined;
        }
    }

    private appendAssistantText(msgId: string, chunk: string): void {
        if (!msgId || !chunk) return;
        const existing = this.assistantTextById.get(msgId) || '';
        const next = existing + chunk;
        this.assistantTextById.set(msgId, next);
        this.assistantTextLengths.set(
            msgId,
            Math.max(this.assistantTextLengths.get(msgId) || 0, next.length),
        );
    }

    private isCompactionSummaryInfo(info: any): boolean {
        if (!info || typeof info !== 'object') return false;
        if (info.summary === true) return true;
        const mode = typeof info.mode === 'string' ? info.mode.toLowerCase() : '';
        const agent = typeof info.agent === 'string' ? info.agent.toLowerCase() : '';
        return mode === 'compaction' || agent === 'compaction';
    }

    private isSyntheticUserMessageInfo(info: any): boolean {
        if (!info || typeof info !== 'object') return false;
        if (this.isCompactionSummaryInfo(info)) return true;
        const mode = typeof info.mode === 'string' ? info.mode.toLowerCase() : '';
        const agent = typeof info.agent === 'string' ? info.agent.toLowerCase() : '';
        if (mode === 'compaction' || agent === 'compaction') return true;
        return false;
    }

    private rememberIgnoredSummaryMessage(sessionId: string | undefined, messageId: string | undefined): void {
        if (!sessionId || !messageId) return;
        const existing = this.ignoredSummaryMessageIdsBySession.get(sessionId) || new Set<string>();
        existing.add(messageId);
        this.ignoredSummaryMessageIdsBySession.set(sessionId, existing);
    }

    private isIgnoredSummaryMessage(sessionId: string | undefined, messageId: string | undefined): boolean {
        if (!sessionId || !messageId) return false;
        return this.ignoredSummaryMessageIdsBySession.get(sessionId)?.has(messageId) === true;
    }

    private getAssistantFingerprint(msgId: string): string {
        const text = this.assistantTextById.get(msgId) || '';
        let hash = 0;
        for (let i = 0; i < text.length; i++) {
            hash = ((hash * 31) + text.charCodeAt(i)) >>> 0;
        }
        return `${text.length}:${hash.toString(16)}`;
    }

    private async getServerConn(forceRefresh = false): Promise<ServerConnection> {
        if (this.supervisorExperiment) {
            await this.supervisorExperiment.ensure(this.workspaceRoot);
            return this.supervisorExperiment.serverConnection();
        }
        return this.serverLocks.getConnection(forceRefresh);
    }

    private async serverFetch(
        reqPath: string,
        init: RequestInit = {},
        options?: ServerFetchOptions
    ): Promise<Response> {
        return this.httpClient.fetch(reqPath, init, options);
    }

    private async checkServerHealth(port: number, password: string, timeoutMs = 1000): Promise<'ok' | 'unauthorized' | 'timeout' | 'connrefused' | 'unreachable'> {
        return this.serverController.checkHealth(this.workspaceRoot, port, password, timeoutMs);
    }

    private supervisorSetup?: Promise<void>;
    public isSupervisorSetupPending(): boolean { return Boolean(this.supervisorSetup); }
    public async assertSupervisorSwitchIdle(): Promise<void> {
        if (this.turnFinalWaitersBySession.size || this.manualCompactions?.size) throw new Error('Supervisor settings are locked while tasks are running.');
        const workspace = this.workspaceRoot;
        const parentSessionId = this.currentSessionId;
        const connection = await this.getServerConn(true);
        if (await this.checkServerHealth(connection.port, connection.lock.password) === 'connrefused') {
            if (workspace !== this.workspaceRoot) throw new Error('Workspace changed. Retry in the target workspace.');
            return;
        }
        await this.bindBackend();
        if (await queryServiceActivity(connection, fetch, this.nativeBackend) !== 'idle') throw new Error('Supervisor settings are locked while tasks or approval requests are active.');
        if (this.getSupervisorStatus() === 'connected' && parentSessionId) {
            // Message attribution and display-title hydration are not restart safety evidence.
            const observed = await this.supervisorIntegration?.read(parentSessionId);
            if (!observed || observed.status !== 'observed') throw new Error(`Supervisor process activity could not be verified (${observed?.reason ?? 'unavailable'}). Retry after observations recover.`);
            if (supervisorSwitchBlocked(observed.view, Boolean(this.nativeBackend))) {
                throw new Error('Supervisor settings are locked while supervised tasks or processes are active.');
            }
        }
        if (await queryServiceActivity(connection, fetch, this.nativeBackend) !== 'idle') throw new Error('Supervisor settings are locked while tasks or approval requests are active.');
        if (workspace !== this.workspaceRoot || this.turnFinalWaitersBySession.size || this.manualCompactions?.size) throw new Error('Workspace or task activity changed. Retry when idle.');
    }
    public enableSupervisor(): Promise<void> {
        if (this.supervisorSetup) return this.supervisorSetup;
        const workspace = this.workspaceRoot;
        const checkWorkspace = () => {
            if (workspace !== this.workspaceRoot) throw new Error('Workspace changed during Supervisor setup. Retry in the target workspace.');
        };
        const operation = (async () => {
            if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before installing Supervisor.');
            // A cold/stopped service has no binding. Discover it before editing; never
            // let undefined silently select the legacy install format after an upgrade.
            await this.ensureServer();
            checkWorkspace();
            const binding = this.protocolBinding;
            if (!binding?.isCurrent()) throw new Error('OpenCode protocol could not be verified. Supervisor configuration was not changed.');
            const changed = await configureSupervisor(workspace, undefined, binding.identity.family);
            checkWorkspace();
            if (!changed) {
                if (this.getSupervisorStatus() === 'connected') return;
                this.setNormalSupervisorEnabled(true);
                await this.readSupervisorProcessState(this.currentSessionId || 'ses_supervisor_setup');
                checkWorkspace();
                if (this.getSupervisorStatus() === 'connected') return;
            }
            await this.assertSupervisorSwitchIdle();
            checkWorkspace();
            this.setNormalSupervisorEnabled(true);
            const confirm = async () => false; // Switch activation never interrupts active work.
            await activateSupervisorService(process.platform, {
                ensure: () => this.ensureServer(), operate: action => this.operateService(action, confirm), checkWorkspace,
            });
            for (let attempt = 0; attempt < 12; attempt++) {
                await this.readSupervisorProcessState('ses_supervisor_setup');
                checkWorkspace();
                if (this.getSupervisorStatus() === 'connected') return;
                await new Promise(resolve => setTimeout(resolve, 500));
            }
            if (this.getSupervisorStatus() === 'connected') return;
            const stage = this.normalSupervisor?.diagnostic() ?? 'integration_unavailable';
            this.logUiDebug(`EXT: supervisor.activation.pending | stage=${stage} | platform=${process.platform}`);
            throw new SupervisorActivationPending(`Supervisor is enabled and configuration is saved; connection is pending at ${stage}. ` +
                (stage === 'launch_binding_missing'
                    ? 'The selected service has no matching GUI launch binding. After your tasks finish, stop that service and reload the VS Code window so the GUI can start it with Supervisor enabled.'
                    : stage === 'plugin_discovery_file'
                        ? 'The plugin has not published its connection file. Check OpenCode plugin installation/startup logs.' +
                            (this.serverProcessManager.getStartupLogPath() ? ` Startup output: ${this.serverProcessManager.getStartupLogPath()}` : '')
                        : 'Check the OpenCode UI Debug output and plugin startup logs. The enabled setting is retained for the next launch.'));
        })();
        this.supervisorSetup = operation;
        void operation.finally(() => { if (this.supervisorSetup === operation) this.supervisorSetup = undefined; }).catch(() => undefined);
        return operation;
    }

    public async operateService(action: 'start' | 'stop' | 'restart', confirm: (action: 'stop' | 'restart') => Promise<boolean>): Promise<string> {
        const workspace = this.workspaceRoot;
        const result = await this.serverController.operate(workspace, action, confirm);
        if (this.workspaceRoot === workspace) {
            if (action === 'stop') this.updateServerStatus('error', 'service-explicitly-stopped');
            else { this.connectEventStream(); this.updateServerStatus('connected', 'service-explicit-operation'); }
        }
        return result;
    }

    public async shutdownServer(): Promise<void> {
        if (this.supervisorExperiment) {
            this.eventStream?.stop();
            this.supervisorIngress?.dispose();
        this.supervisorAssistantObserver?.dispose();
            this.supervisorExperiment.dispose();
            return;
        }
        await this.serverController.shutdown();
    }

    private async buildServeSpawn(args: string[]): Promise<{ command: string; args: string[] }> {
        const bin = await this.resolveBin();
        return this.buildSpawn(bin, args);
    }

    private async requestJson<T>(method: string, path: string, body?: any): Promise<T> {
        return this.httpClient.requestJson<T>(method, path, body);
    }

    private readonly protocolOwner = new ProtocolConnectionOwner();
    private protocolBinding?: ProtocolBinding;
    private nativeEvents?: V2EventIntegration;
    private nativeTools = new Map<string, Record<string, unknown>>();
    private nativeChildPresentation = new Map<string,{rootId:string;assistantId:string;title:string}>();
    public getNativeChildPresentation(parent:string,child:string){return this.nativeChildPresentation.get(parent+':'+child);}
    private readonly goalReplies = new GoalReplyReader((session,id)=>this.normalSupervisor?.lookupNativeReceipt(session,id)??Promise.resolve(undefined));
    private readonly goalHistory = new GoalHistoryReader();
    private readonly goalRoots = new GoalRootReader();
    private readonly inboxSteering = new InboxSteering(async () => { await this.ensureServer(); return this.protocolBinding; });
    private readonly nativeCompaction = new NativeCompaction(() => this.protocolBinding);
    public usesBackendCompactionModel(): boolean { return Boolean(this.nativeBackend); }
    public steerQueuedPrompt(input: SteeringInput) { return this.getWorkspaceMutationGate().admit(()=>this.inboxSteering.steer(input)); }
    private get nativeBackend(): V2Backend | undefined { return this.protocolBinding?.native; }
    private invalidateBackend(): void {
        this.protocolBinding?.native?.associations.dispose();
        this.protocolOwner?.invalidate(); this.protocolBinding = undefined; this.nativeEvents = undefined;
        this.nativeTools?.clear();
        this.nativeChildPresentation?.clear();
        this.nativeTextDeltaLengthsByPart?.clear();
        this.replyMetadataStream?.clear();
        this.promptWatchdog?.clear();
        this.backgroundObservationRevisions?.clear();
        this.goalReplies?.clear();
        this.goalHistory?.clear();
        this.backgroundRouter?.clear();this.backgroundReader?.clearRouting();this.nativeAppendRootsBySession?.clear();
    }
    private readonly nativeAppendRootsBySession=new Map<string,Map<string,string>>();
    private readonly replyMetadataStream=new ReplyMetadataStream();
    private promptReviewGuard?: (scope:ReviewScope&{anchorId?:string})=>Promise<boolean>;
    public setPromptReviewGuard(guard:(scope:ReviewScope&{anchorId?:string})=>Promise<boolean>){this.promptReviewGuard=guard;}
    private foregroundPromptRoot(session:string){const id=this.currentTurnUserMsgIdBySession.get(session);return id?this.nativeAppendRootsBySession.get(session)?.get(id)||id:undefined;}
    private readonly promptReview=new PromptReview({
        binding:()=>this.protocolBinding,
        eligible:s=>!this.canceledActiveTurnBySession.get(s.sessionId)&&(this.turnStateBySession.has(s.sessionId)&&!this.turnFinishedBySession.has(s.sessionId)&&this.foregroundPromptRoot(s.sessionId)===s.rootId||!!this.backgroundReader.pendingScope(s.sessionId,s.rootId)),
        foreground:s=>this.turnStateBySession.has(s.sessionId)&&this.foregroundPromptRoot(s.sessionId)===s.rootId,
        visible:s=>this.promptReviewGuard?.({...s,anchorId:this.backgroundReader.pendingScope(s.sessionId,s.rootId)?.anchorId})??Promise.resolve(false),
        children:s=>[...new Set((this.backgroundReader.changeProof(s.sessionId,s.rootId)?.children||[]).filter(c=>c.rootId===s.rootId&&!c.ambiguous).map(c=>c.childId))],
        healthy:async s=>{
            if(!this.normalSupervisor||this.normalSupervisor.status()!=='connected')return false;
            const view=await this.readSupervisorState(s.sessionId);if(view.status!=='observed')return false;
            const children=new Set((this.backgroundReader.changeProof(s.sessionId,s.rootId)?.children||[]).filter(c=>c.rootId===s.rootId&&!c.ambiguous).map(c=>c.childId));
            return view.view.executions.some(e=>children.has(e.childSessionId)&&e.health==='running'&&!e.coverageUnknown&&e.lastObservationAgeMs!==null&&e.lastObservationAgeMs<15000&&e.lastActivityAgeMs<300000);
        },
        register:(s,id)=>{const roots=this.nativeAppendRootsBySession.get(s.sessionId)||new Map<string,string>();roots.set(id,s.rootId);this.nativeAppendRootsBySession.set(s.sessionId,roots);return()=>{roots.delete(id);};},
        mutate:work=>this.getWorkspaceMutationGate().admit(work),
    });
    private readonly promptWatchdog=new PromptWatchdog({review:s=>this.promptReview.run(s),log:line=>this.logUiDebug(line)});
    private readonly backgroundObservationRevisions=new Map<string,number>();
    public isBackgroundObservationCurrent(round:BackgroundRound){return this.backgroundObservationRevisions.get(round.sessionId+':'+round.version)===this.getWorkspaceMutationGate().revision;}
    private readonly backgroundRouter = new BackgroundEventRouter({
        assistantRoot: async(session,id)=>this.protocolBinding?.native?.associations.root(session,id),
        message: async (session,id) => { const backend=this.protocolBinding?.native; if(!backend)throw Error('Native service unavailable'); return backend.sessions.message(session,id); },
        reportRoot: (session,child) => this.backgroundReader.reportRoot(session,child),
        inputRoot: async (session,id) => {
            const binding = this.protocolBinding;
            if (!binding?.native) return;
            const records = await binding.native.transcript(session, 200);
            if (binding !== this.protocolBinding || !binding.isCurrent()) return;
            return (await binding.native.associations.resolve(session,records,this.nativeAppendRootsBySession.get(session))).roots.get(id);
        },
        messageRoot: (session,id) => {
            const append=this.nativeAppendRootsBySession.get(session)?.get(id);if(append)return append;
            const associations=this.protocolBinding?.native?.associations;
            return associations?.has(session,id)?associations.root(session,id):this.backgroundReader.messageRoot(session,id);
        },
        foregroundRoot: session => {const id=this.currentTurnUserMsgIdBySession.get(session);return id?this.nativeAppendRootsBySession.get(session)?.get(id)||id:undefined;},
        alertRoot: async(session,id)=>(await this.normalSupervisor?.lookupNativeReceipt(session,id))?.rootId,
    });
    private readonly backgroundReader = new BackgroundRoundReader((session,id)=>this.normalSupervisor?.lookupNativeReceipt(session,id)??Promise.resolve(undefined));
    private workspaceMutationGate?:WorkspaceMutationGate;
    private getWorkspaceMutationGate(){return this.workspaceMutationGate??=new WorkspaceMutationGate();}
    public async hasNativeBackgroundWriters(sessionId:string):Promise<boolean>{
        const backend=this.nativeBackend;if(!backend)return false;
        try{return (await readSessionRuntime(backend,sessionId,'background')).children.length>0;}
        catch(error){this.logUiDebug(`EXT: background.writers.unknown | sessionId=${sessionId} | error=${String(error)}`);return true;}
    }
    public async deferNativePromptChanges(sessionId:string,rootId:string,anchorId:string):Promise<void>{
        if(this.gitUndoAvailable&&this.gitUndo&&this.isSessionUndoEnabled(sessionId))await this.gitUndo.markPromptChangesPending(sessionId,rootId,anchorId);
    }
    public async finishUncheckpointedPrompt(scope:BackgroundScope,files:string[],replyId?:string):Promise<void>{
        if(!this.gitUndoAvailable||!this.gitUndo||!this.isSessionUndoEnabled(scope.sessionId))return;
        if(await this.gitUndo.hasUncheckpointedPromptChanges?.(scope.sessionId,scope.rootId))return;
        const binding=this.protocolBinding,gate=this.getWorkspaceMutationGate(),revision=gate.revision;
        if(!binding?.native)return;
        try{
            const rounds=await this.readBackgroundRounds([scope],new Map([[scope.anchorId,scope.rootId]]));
            const closed=rounds.some(r=>r.rootId===scope.rootId&&r.replyId===(replyId||scope.anchorId)&&['complete','failed'].includes(r.phase))||
                (!replyId||replyId===scope.anchorId)&&this.backgroundReader.foregroundComplete(scope);
            if(!closed||binding!==this.protocolBinding||!binding.isCurrent())return;
            await gate.commit(revision,async()=>{
                if(binding!==this.protocolBinding||!binding.isCurrent())return;
                await this.gitUndo!.markPromptCheckpointUnavailable(scope.sessionId,scope.rootId,scope.anchorId,normalizeTouchedFiles(this.workspaceRoot,files),replyId?[replyId]:[]);
            });
        }catch{this.logUiDebug(`EXT: background.checkpoint.state.uncertain | sessionId=${scope.sessionId} | rootId=${scope.rootId}`);}
    }
    public async settleNativePromptChanges(scope:BackgroundScope,replyId?:string,_legacyPublish?:(files:NativePromptFileList)=>Promise<boolean>):Promise<NativePromptFileList|undefined>{
        const binding=this.protocolBinding;
        if(!binding?.native||!binding.isCurrent())return;
        if(!replyId&&(!this.gitUndo||!await this.gitUndo.hasPendingPromptChanges(scope.sessionId,scope.rootId)))return {files:[],shared:[]};
        const owns=(proof:ReturnType<BackgroundRoundReader['changeProof']>)=>{
            const owner=(id:string)=>proof?.owners.get(id)===scope.rootId||
                proof?.taskIds?.has(scope.rootId)&&proof.declaredOwners?.get(id)===scope.rootId;
            return proof?.owners.get(scope.rootId)===scope.rootId&&owner(scope.anchorId)&&(!replyId||owner(replyId));
        };
        let proof=this.backgroundReader.changeProof(scope.sessionId,scope.rootId);
        if(!owns(proof)){
            await this.readBackgroundRounds([scope],new Map([[scope.anchorId,scope.rootId]]));
            proof=this.backgroundReader.changeProof(scope.sessionId,scope.rootId);
        }
        if(binding!==this.protocolBinding||!binding.isCurrent())return;
        if(!owns(proof))throw Error('Prompt change ownership proof unavailable');
        const collected=await collectReportedTaskFiles(binding.native,proof!,scope.sessionId,scope.rootId,paths=>normalizeTouchedFiles(this.workspaceRoot,paths),()=>binding===this.protocolBinding&&binding.isCurrent());
        const report=collected.files;
        // A missing report is unknown, not permission to scan another task or the workspace.
        if(report===undefined){
            this.logUiDebug(`EXT: background.changes.missing-report | sessionId=${scope.sessionId} | rootId=${scope.rootId}`);
            return {files:[],shared:[],settlementPending:true};
        }
        const files=await filterWorkspaceGitFiles(this.workspaceRoot,report)??
            (this.gitUndo?await this.gitUndo.filterPromptFiles(scope.sessionId,scope.rootId,report):report);
        if(binding!==this.protocolBinding||!binding.isCurrent())return;
        if(!collected.complete){
            this.logUiDebug(`EXT: background.changes.incomplete-reports | sessionId=${scope.sessionId} | rootId=${scope.rootId}`);
            return {files,shared:[],settlementPending:true};
        }
        if(!this.gitUndoAvailable||!this.gitUndo||!this.isSessionUndoEnabled(scope.sessionId))return {files,shared:[],settlementPending:files.length>0};
        const gitUndo=this.gitUndo;
        try{
            // The report fixes the paths. Only the short checkpoint write shares admission's gate.
            return await this.getWorkspaceMutationGate().checkpoint(async()=>{
                if(binding!==this.protocolBinding||!binding.isCurrent())return;
                const changes=await this.buildValidatedAuthoritativeChangeSpecs(scope.sessionId,scope.rootId,files);
                const committed=await gitUndo.commitReportedPromptChanges(scope.sessionId,scope.rootId,scope.anchorId,changes,replyId?[replyId]:[]);
                this.logUiDebug(`EXT: background.changes | sessionId=${scope.sessionId} | rootId=${scope.rootId} | source=task-reports | files=${committed.touchedFiles.length} | commit=${committed.commitHash||'none'}`);
                return {files:committed.touchedFiles,shared:[],commitHead:committed.commitHash,commitBase:committed.baseCommit};
            });
        }catch(error){
            this.logUiDebug(`EXT: background.commit.unavailable | sessionId=${scope.sessionId} | rootId=${scope.rootId} | error=${String(error)}`);
            return {files,shared:[],settlementPending:true};
        }
    }
    public get supportsIndependentBackgroundTasks(): boolean { return !!this.nativeBackend; }
    public async isNativePromptFinal(scope:BackgroundScope):Promise<boolean>{
        return this.supportsIndependentBackgroundTasks&&this.backgroundReader.foregroundComplete(scope);
    }
    public beginBackgroundHandoff(scope:BackgroundScope):void{
        this.backgroundReader.beginHandoff(scope);
    }
    public canAppendToBackground(session:string,root:string):boolean{
        return this.supportsIndependentBackgroundTasks&&!!(this.backgroundReader.pendingScope(session,root)||this.backgroundReader.handoffScope(session,root));
    }
    /** Admit a follow-up to a verified pending root without opening or mutating a foreground turn. */
    public async appendBackgroundPrompt(session:string,root:string,text:string):Promise<{inboxId:string;anchorId:string;generation:number;uncertain?:boolean}>{
        const scope=this.backgroundReader.pendingScope(session,root)??this.backgroundReader.handoffScope(session,root),binding=this.protocolBinding;
        if(!scope||!binding?.native)throw Error('This background task is no longer appendable.');
        const rounds=await this.readBackgroundRounds([scope],new Map([[scope.anchorId,root]]));
        const round=rounds.find(r=>r.sessionId===session&&r.rootId===root&&r.anchorId===scope.anchorId);
        if(!round||['complete','failed'].includes(round.phase)||binding!==this.protocolBinding||!binding.isCurrent())throw Error('This background task is no longer appendable.');
        const inboxId=`msg_${Date.now().toString(36)}_${crypto.randomBytes(10).toString('hex')}`;
        const roots=this.nativeAppendRootsBySession.get(session)||new Map<string,string>();roots.set(inboxId,root);this.nativeAppendRootsBySession.set(session,roots);
        try{await this.getWorkspaceMutationGate().admit(async()=>{
            if(binding!==this.protocolBinding||!binding.isCurrent())throw Error('Background append service binding changed.');
            if(this.backgroundReader.pendingScope(session,root)?.anchorId!==scope.anchorId)throw Error('This background task is no longer appendable.');
            await binding.native!.sessions.admit(session,{id:inboxId,...internalTaskPrompt(text,session,root),delivery:'queue'});
        });}
        catch(error){
            if(error instanceof BackendOperationError&&error.reason==='ambiguous')return {inboxId,anchorId:scope.anchorId,generation:binding.generation,uncertain:true};
            roots.delete(inboxId);throw error;
        }
        return {inboxId,anchorId:scope.anchorId,generation:binding.generation,...(binding!==this.protocolBinding||!binding.isCurrent()?{uncertain:true}:{})};
    }
    public backgroundRootRepair(round: BackgroundRound) {
        const native=this.protocolBinding?.native;
        return native&&this.protocolBinding?.isCurrent()?this.backgroundReader.rootRepair(native,round):undefined;
    }
    public async readBackgroundRounds(scopes: BackgroundScope[], canonicalAnchors:ReadonlyMap<string,string>=new Map(),appendRoots:ReadonlyMap<string,string>=new Map()) {
        const binding = this.protocolBinding;
        if (!binding) throw new Error('OpenCode service is not connected.');
        if (!binding.native) return [];
        const session=scopes[0]?.sessionId;
        const known=this.nativeAppendRootsBySession.get(session)||new Map<string,string>();
        for(const [id,root] of appendRoots)known.set(id,root);
        while(known.size>256)known.delete(known.keys().next().value!);
        if(session)this.nativeAppendRootsBySession.set(session,known);
        while(this.nativeAppendRootsBySession.size>32)this.nativeAppendRootsBySession.delete(this.nativeAppendRootsBySession.keys().next().value!);
        const revision=this.getWorkspaceMutationGate().revision;
        const result = await this.backgroundReader.read(binding.native, scopes,canonicalAnchors,known);
        if (binding !== this.protocolBinding || !binding.isCurrent()) throw new Error('Background service changed.');
        if(revision!==this.getWorkspaceMutationGate().revision)throw Error('Background inputs changed during observation');
        for(const round of result)this.backgroundObservationRevisions.set(round.sessionId+':'+round.version,revision);
        while(this.backgroundObservationRevisions.size>256)this.backgroundObservationRevisions.delete(this.backgroundObservationRevisions.keys().next().value!);
        for(const round of result){const scope={sessionId:round.sessionId,rootId:round.rootId};if(['complete','failed'].includes(round.phase))this.promptWatchdog.stop(scope);else{this.promptWatchdog.watch(scope);this.promptWatchdog.progress(scope,backgroundProgressKey(round));}}
        return result;
    }
    private async bindBackend(): Promise<void> {
        const directory = this.workspaceRoot, connection = await this.getServerConn();
        const binding = await this.protocolOwner.bind(connection, directory);
        if (!binding.isCurrent() || directory !== this.workspaceRoot) throw new Error('OpenCode connection changed. Retry in the target workspace.');
        if (this.protocolBinding === binding) return;
        this.protocolBinding?.native?.associations.dispose();
        this.protocolBinding = binding;
        if(binding.native){
            binding.native.associationAlertReceipt=(session,id)=>this.normalSupervisor?.lookupNativeReceipt(session,id)??Promise.resolve(undefined);
            binding.native.associationAppends=session=>this.nativeAppendRootsBySession.get(session);
            binding.native.associationObserved=(session,id,root,decision)=>this.logUiDebug(`EXT: native.association | sessionId=${session} | messageId=${id} | rootId=${root||'unassigned'} | source=${decision?.source||'unassigned'}`);
        }
        if (binding.native) this.nativeEvents = new V2EventIntegration(binding.native, {
            isCurrent: binding.isCurrent,
            session: info => this.handleClassifiedServerEvent('session.created', { info }, 'sse', 0),
            route: event => this.routeNativeEvent(event),
            accepts: id => !this.turnFinishedBySession.has(id) && (this.turnStateBySession.has(id) || this.subagentToParentSessionMap.has(id)),
            unowned: event => { if (this.goalReplies.shouldRefresh(event)) this.emitChatEvents([{ type: 'goalReplyChanged', sessionId: event.sessionId }]); },
            step: event => this.acceptNativeStep(event), text: event => this.acceptNativeText(event),
            tool: event => this.acceptNativeTool(event),
            delivered: (id, messageId) => this.acceptNativeDelivered(id, messageId),
            reconcile: (id, event) => this.reconcileNativeExecution(id, event),
            interaction: id => this.emitChatEvents([{ type: 'questionChanged', sessionId: id }]),
            compaction: event => this.nativeCompaction.observe(event),
            activity: event => { if (event.sessionId) {this.lastSseAtBySession.set(event.sessionId, Date.now());const root=event.assistantMessageId?this.backgroundRouter.messageRoot(event.sessionId,event.assistantMessageId):undefined;if(root)this.promptWatchdog.progress({sessionId:event.sessionId,rootId:root});} },
            failure: (id, error) => this.logUiDebug(`EXT: native.event.failure | sessionId=${id || 'none'} | error=${String(error)}`),
        });
    }
    private acceptNativeStep(event: BackendEvent): void {
        const id = event.sessionId!, ref = event.payload.model as Record<string, unknown> | undefined;
        this.handleClassifiedServerEvent('message.updated', { info: { id: event.assistantMessageId, sessionID: id,
            role: 'assistant', parentID: this.backgroundRouter.messageRoot(id,event.assistantMessageId!) || this.currentTurnUserMsgIdBySession.get(id) || this.pendingUserMsgIdBySession.get(id),
            agent: event.payload.agent, modelID: ref?.id, providerID: ref?.providerID, variant: ref?.variant,
            time: { created: event.payload.started ?? event.createdAt ?? Date.now() } } }, 'sse', 0);
    }
    private acceptNativeText(event: BackendEvent): void {
        if (!['session.text.delta', 'session.text.ended'].includes(event.type)) return;
        const messageId = event.assistantMessageId!, part: Record<string, unknown> = { id: `${messageId}_${event.ordinal}`, sessionID: event.sessionId,
            messageID: messageId, type: 'text', ...(event.type.endsWith('.delta') ? { delta: event.payload.delta } : { text: event.payload.text }) };
        const streamKey=event.sessionId+':'+messageId+':'+event.ordinal;
        if(typeof part.text==='string')part.text=this.replyMetadataStream.ended(streamKey,part.text);
        if(typeof part.delta==='string')part.delta=this.replyMetadataStream.delta(streamKey,part.delta);
        if (typeof part.delta === 'string') {
            const key = this.getAssistantTextLengthPartKey(messageId, part);
            const received = this.nativeTextDeltaLengthsByPart.get(key) || 0;
            const shown = this.assistantTextLengthsByPart.get(key) || 0;
            const next = received + part.delta.length;
            this.nativeTextDeltaLengthsByPart.set(key, next);
            this.assistantTextLengthsByPart.set(key, Math.max(shown, next));
            // A transcript read may be ahead of queued live deltas. Its full value
            // and these increments address the same part, not additional text.
            part.delta = part.delta.slice(Math.max(0, shown - received));
            if (!part.delta) return;
        }
        this.handleClassifiedServerEvent('message.part.updated', { part: publicProtocolValue(part) }, 'sse', 0);
    }
    private async acceptNativeTool(event: BackendEvent): Promise<void> {
        const binding = this.protocolBinding, turn = this.turnStateBySession.get(event.sessionId || '');
        const key = JSON.stringify([event.sessionId, event.assistantMessageId, event.callId]);
        const part = nativeToolFragment(event, this.nativeTools.get(key));
        if (!part) return;
        this.nativeTools.set(key, part);
        const state = part.state as Record<string, unknown>;
        const input = state.input as Record<string, unknown> | undefined;
        const confirmed = (state.metadata as Record<string,unknown>|undefined)?.sessionID;
        const root = event.sessionId&&event.assistantMessageId?this.backgroundRouter.messageRoot(event.sessionId,event.assistantMessageId):undefined;
        if(part.tool==='subagent'&&typeof confirmed==='string'&&root&&typeof input?.description==='string'){
            this.nativeChildPresentation.set(event.sessionId+':'+confirmed,{rootId:root,assistantId:event.assistantMessageId!,title:input.description.slice(0,500)});
            while(this.nativeChildPresentation.size>256)this.nativeChildPresentation.delete(this.nativeChildPresentation.keys().next().value!);
        }
        const child = typeof input?.sessionID === 'string' ? input.sessionID : undefined;
        if (part.tool === 'subagent' && child && event.type === 'session.tool.called') {
            try { await this.restoreNativeSubagentCall(event, child, typeof input?.agent === 'string' ? input.agent : undefined); }
            catch { this.logUiDebug(`[EXT][SUBAGENT_ROUTE_DROP] phase=reuse agentSessionId=${child} reason=identity-read-failed`); }
            if (binding !== this.protocolBinding || binding && !binding.isCurrent()
                || turn !== this.turnStateBySession.get(event.sessionId || '')
                || this.turnFinishedBySession.has(event.sessionId || '')) return;
        }
        this.handleClassifiedServerEvent('message.part.updated', { part: publicProtocolValue(part) }, 'sse', 0);
        if (part.tool === 'subagent' && child && ['completed', 'error'].includes(String(state.status))
            && this.subagentToParentSessionMap.get(child) === event.sessionId) await this.reconcileNativeExecution(child);
    }

    private async restoreNativeSubagentCall(event: BackendEvent, childId: string, agent?: string): Promise<void> {
        const parent = event.sessionId, binding = this.protocolBinding, backend = binding?.native;
        if (!parent || !backend || childId === parent || !/^ses_[A-Za-z0-9_-]+$/.test(childId)) return;
        const turn = this.turnStateBySession.get(parent);
        if (!turn || this.turnFinishedBySession.has(parent)) return;
        const child = await backend.sessions.getSession(childId);
        if (this.protocolBinding !== binding || !binding.isCurrent() || this.turnStateBySession.get(parent) !== turn
            || this.turnFinishedBySession.has(parent) || child.id !== childId || child.parentId !== parent) return;
        const directory = child.location.directory;
        const pathKey = (value: string) => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
        if (typeof directory !== 'string' || pathKey(directory) !== pathKey(this.workspaceRoot)) return;
        const previousParent = this.subagentToParentSessionMap.get(childId);
        if (previousParent && previousParent !== parent) return;
        const startedAt = event.createdAt ?? Date.now();
        if (startedAt < (this.currentTurnStartedAtBySession.get(parent) ?? 0)
            || startedAt <= (this.finishedTurnAtBySession.get(childId) ?? 0)) return;
        // Reuse the existing child lifecycle owner, then publish its new invocation.
        const reopen = !this.turnStateBySession.has(childId) || this.turnFinishedBySession.has(childId)
            || this.turnFinalResolvedBySession.has(childId);
        if (reopen) {
            this.startTurnWithOp(childId, `native-subagent:${event.id}`);
            this.currentTurnStartedAtBySession.set(childId, startedAt);
        }
        this.registerSubagentSession(childId, parent);
        this.emitChatEvents([{ type: 'session', sessionId: childId, parentSessionId: parent,
            // A child can retain its transport turn long after its previous card completed.
            // Send the dispatch time without resetting a shared turn or its pending changes.
            agent, nativeExecutionStartedAt: startedAt, source: 'sse' }]);
    }
    private async readMessages(sessionId: string, limit?: number): Promise<any[]> {
        if (this.nativeBackend) return this.nativeBackend.history(sessionId, limit);
        return this.requestJson<any[]>('GET', `/session/${sessionId}/message${limit === undefined ? '' : `?limit=${limit}`}`);
    }
    private async acceptNativeDelivered(sessionId: string, messageId: string): Promise<void> {
        const binding = this.protocolBinding, turn = this.turnStateBySession.get(sessionId);
        const childParent = this.subagentToParentSessionMap.get(sessionId);
        const record = await binding?.native?.sessions.message(sessionId, messageId);
        if (!record || binding !== this.protocolBinding || turn !== this.turnStateBySession.get(sessionId)) return;
        if (childParent !== this.subagentToParentSessionMap.get(sessionId)) return;
        const goalSynthetic = record.kind === 'synthetic' && (record.native.metadata as Record<string, unknown> | undefined)?.source === 'goal';
        if(reviewTask(messageId,sessionId,record.native.metadata))return;
        if (goalSynthetic && this.currentTurnUserMsgIdBySession.has(sessionId)) {
            // Hidden Goal continuations belong to the existing visible turn root.
            // They must not become a new user bubble or orphan its final.
            return;
        }
        const item = record.kind === 'user' || goalSynthetic ? {
            info: { id: messageId, sessionID: sessionId, role: 'user', time: { created: record.createdAt } },
        } : undefined;
        if (item?.info.role === 'user') {
            this.handleClassifiedServerEvent('message.updated', { info: item.info }, 'sse', 0);
            // V1 append acknowledgement retains the root anchor. Native delivery
            // proves which input owns the next step, including a steered append.
            this.setCurrentTurnUserMsgId(sessionId, messageId, 'native-inbox-delivered');
        }
    }
    public async readGoal(sessionId: string, replyScope?: GoalReplyScope, historyIds?: string[]): Promise<GoalSnapshot> {
        const binding = this.protocolBinding;
        if (!binding) throw new Error('OpenCode service is not connected.');
        if (!binding.native) return { supported: false, goal: null };
        const adapter = new V2GoalAdapter(binding.native.transport);
        const result = await adapter.read(sessionId);
        if (historyIds?.length && sessionId) {
            const history = await this.goalHistory.read(binding.native, sessionId, historyIds);
            if (history.length) result.goalHistory = history;
            if (result.goal && !history.some(v => v.kind === 'root' && v.goalId === result.goal!.id)) {
                try { result.goalRoot = await this.goalRoots.read(binding.native, sessionId, result.goal, historyIds); }
                catch (error) { this.logUiDebug(`EXT: goal.root.recovery.failed | sessionId=${sessionId} | error=${String(error)}`); }
                if (result.goalRoot) {
                    const current = await adapter.read(sessionId);
                    if (current.goal?.id !== result.goal.id || current.goal.updatedAt !== result.goal.updatedAt || current.goal.status !== result.goal.status) {
                        if (this.protocolBinding !== binding || !binding.isCurrent()) throw new Error('OpenCode service changed; refresh Goal.');
                        return { ...current, goalHistory: result.goalHistory };
                    }
                }
            }
        }
        if (this.protocolBinding !== binding || !binding.isCurrent()) throw new Error('OpenCode service changed; refresh Goal.');
        if (!result.goal || !sessionId) return result;
        if (result.goal.status === 'complete' && replyScope?.goalId !== result.goal.id) return result;
        let runtime: GoalRuntime | undefined, reply: GoalSnapshot['reply'], replyError: string | undefined;
        if (result.goal.status !== 'complete') {
            try {
                runtime = await readGoalRuntime(binding.native, sessionId, result.goal.id);
                if (runtime.children.some(child => child.tools.some(tool => tool.name === 'supervisor_process_wait' && tool.status === 'running' && tool.executionId))) {
                    const observed = await this.readSupervisorProcessState(sessionId).catch(() => undefined);
                    runtime = goalProcessMetrics(runtime, sessionId, observed?.status === 'observed' ? observed.view : undefined);
                }
            }
            catch { runtime = { goalId: result.goal.id, observedAt: Date.now(), available: false, parentRunning: false, children: [] }; }
        }
        if (replyScope?.goalId === result.goal.id) {
            try { reply = await this.goalReplies.read(binding.native, sessionId, replyScope); }
            catch (error) { replyError = 'Goal reply is unavailable; retrying.'; this.logUiDebug(`EXT: goal.reply.read.failed | sessionId=${sessionId} | goalId=${result.goal.id} | error=${String(error)}`); }
        }
        const latest = await adapter.read(sessionId);
        if (this.protocolBinding !== binding || !binding.isCurrent()) throw new Error('OpenCode service changed; refresh Goal.');
        if (latest.goal?.id !== result.goal.id || latest.goal.updatedAt !== result.goal.updatedAt || latest.goal.status !== result.goal.status) return { ...latest, goalHistory: result.goalHistory };
        return { ...latest, goalHistory: result.goalHistory, ...(result.goalRoot ? { goalRoot: result.goalRoot } : {}), ...(runtime ? { runtime } : {}), ...(reply ? { reply } : {}), ...(replyError ? { replyError } : {}) };
    }

    public async commandGoal(sessionId: string, action: GoalAction, expectedGoalId?: string): Promise<void> {
        const binding = this.protocolBinding;
        if (!binding?.native || !binding.isCurrent()) throw new Error('Goal requires a connected native OpenCode service.');
        await new V2GoalAdapter(binding.native.transport).command(sessionId, action, expectedGoalId);
    }
    public async reviewDisplayedChildCards(parent: string, ids: string[]) {
        const binding = this.protocolBinding;
        if (!binding?.native || !binding.isCurrent()) return [];
        return reviewChildCards(binding.native, parent, ids, () => this.protocolBinding === binding && binding.isCurrent());
    }
    public async refreshRegisteredChildCompletions(parentSessionId: string): Promise<void> {
        const binding = this.protocolBinding;
        if (!binding?.native || !binding.isCurrent()) return;
        const children = [...this.subagentToParentSessionMap].filter(([, parent]) => parent === parentSessionId).map(([id]) => id);
        // Selection reconciles only currently registered children, never historical
        // descendants. Existing replay/terminal guards retain ownership of changes.
        for (let index = 0; index < children.length; index += 4) {
            if (this.protocolBinding !== binding || !binding.isCurrent()) return;
            await Promise.allSettled(children.slice(index, index + 4).map(async id => {
                const child = await binding.native!.sessions.getSession(id);
                if (this.protocolBinding !== binding || !binding.isCurrent() || child.parentId !== parentSessionId
                    || this.subagentToParentSessionMap.get(id) !== parentSessionId) return;
                if (['succeeded', 'interrupted', 'failed'].includes(String(child.native.outcome))) await this.reconcileNativeExecution(id);
            }));
        }
    }
    private async routeNativeEvent(event: BackendEvent): Promise<boolean> {
        const binding = this.protocolBinding, id = event.sessionId;
        const turn = id && this.turnStateBySession.get(id);
        const accepted = await this.backgroundRouter.accepts(event);
        // A report for A may immediately follow B's answer without session idle.
        // Either boundary can wake the check. Only B's own terminal record counts.
        if (!accepted && (event.type === 'session.execution.succeeded' || event.type === 'session.inbox.delivered') && id && turn &&
            binding === this.protocolBinding && binding?.isCurrent() && turn === this.turnStateBySession.get(id) &&
            !this.subagentToParentSessionMap.has(id) && !this.turnFinalResolvedBySession.has(id)) {
            await this.reconcileNativeExecution(id, undefined, true);
        }
        return accepted;
    }

    private async reconcileNativeExecution(sessionId: string, event?: BackendEvent, proofOnly = false): Promise<void> {
        if (this.turnFinishedBySession.has(sessionId)) return;
        const binding = this.protocolBinding, turn = this.turnStateBySession.get(sessionId), backend = binding?.native;
        const childParent = this.subagentToParentSessionMap.get(sessionId);
        if (!backend) return;
        const input = this.currentTurnUserMsgIdBySession.get(sessionId);
        const root = childParent ? input : this.foregroundPromptRoot(sessionId);
        const projection = root && typeof backend.executionProjection === 'function'
            ? await backend.executionProjection(sessionId, root) : await backend.projection(sessionId);
        // The canonical root proves ownership. The delivered input fences this
        // generation, including when an append arrives during the history read.
        if (input !== this.currentTurnUserMsgIdBySession.get(sessionId)) return;
        let messages = projection.messages;
        if (!childParent && root && input) {
            const appendRoots = this.nativeAppendRootsBySession.get(sessionId);
            const required = new Set<string>();
            if (input !== root) required.add(input);
            for (const id of this.appendTurnStateBySession.get(sessionId)?.appendUserMsgIds || []) {
                if (appendRoots?.get(id) === root) required.add(id);
            }
            // An admitted append may still be queued, or the delivered SSE event
            // may lag behind history. Use transcript order across multiple appends.
            if (required.size) {
                let boundary = -1;
                for (const [index, item] of messages.entries()) {
                    if (item.info.role === 'user' && required.delete(String(item.info.id))) boundary = index;
                }
                if (required.size || boundary < 0) return;
                // Retain the user record for native interruption verification.
                messages = messages.slice(boundary);
            }
        }
        if (!binding.isCurrent() || binding !== this.protocolBinding || turn !== this.turnStateBySession.get(sessionId)) return;
        if (childParent !== this.subagentToParentSessionMap.get(sessionId)) return;
        // Supervisor-created children have no GUI-admitted turn. Recover their native
        // user identity before applying the existing replay and completion guards.
        if (childParent && !this.currentTurnUserMsgIdBySession.has(sessionId)) {
            const user = [...messages].reverse().find(item => item.info.role === 'user');
            if (typeof user?.info.id === 'string') this.setCurrentTurnUserMsgId(sessionId, user.info.id, 'native-child-reconcile');
        }
        // Deliberate native interruption can end execution without writing an idle record.
        // The event is only evidence for this owner after fresh active/inbox/interaction checks.
        if (!projection.outcome && projection.active === false && turn && event?.type === 'session.execution.interrupted'
            && event.payload.reason !== 'shutdown' && typeof event.createdAt === 'number'
            && event.createdAt >= (this.currentTurnStartedAtBySession.get(sessionId) ?? Infinity)
            && [...messages].reverse().find(item => item.info.role === 'user')?.info.id === this.currentTurnUserMsgIdBySession.get(sessionId)) {
            const [inbox, permissions, forms] = await Promise.all([
                backend.sessions.inbox(sessionId), backend.interactions.permissions(sessionId), backend.interactions.forms(sessionId),
            ]);
            if (!binding.isCurrent() || binding !== this.protocolBinding || turn !== this.turnStateBySession.get(sessionId)) return;
            if (!inbox.length && !permissions.length && !forms.length) {
                turn.terminalError = 'OpenCode execution was interrupted.';
                this.resolveTurnFinal(sessionId, 'session-error-abort');
                return;
            }
        }
        let acceptedTerminal = false;
        const latestAssistantId = [...messages].reverse().find(item => item.info.role === 'assistant')?.info.id;
        const owned = messages.filter(item => item.info.role === 'assistant' && this.shouldReplayResyncMessage(sessionId, item.info));
        if (proofOnly && (this.turnFinalResolvedBySession.has(sessionId) || this.turnFinishedBySession.has(sessionId)
            || owned.at(-1)?.info.finish !== 'stop')) return;
        for (const item of owned) {
            const info = item.info;
            this.handleClassifiedServerEvent('message.updated', { info: { ...info, finish: undefined, time: { created: (info.time as any)?.created } } }, 'sse', 0);
            for (const part of item.parts) this.handleClassifiedServerEvent('message.part.updated', { part: publicProtocolValue(part) }, 'sse', 0);
            if ((childParent || item === owned.at(-1)) && (info.finish === 'stop' || info.error)) {
                acceptedTerminal = true;
                this.handleClassifiedServerEvent('message.updated', { info }, 'sse', 0);
                if (childParent && info.id === latestAssistantId
                    && (projection.outcome === 'succeeded' || projection.outcome === 'interrupted' || projection.outcome === 'failed') && projection.active === false
                    && this.consumePhaseOnce(sessionId, String(info.id), 'native-child-terminated')) {
                    this.emitChatEvents([{ type: 'subagentTerminated', sessionId, parentSessionId: childParent,
                        assistantMsgId: String(info.id), subagentOutcome: projection.outcome === 'succeeded' ? 'done' : projection.outcome === 'interrupted' ? 'cancelled' : 'failed' }]);
                }
                if (!this.subagentToParentSessionMap.has(sessionId)) {
                    this.markTurnFinal(sessionId, String(info.id), 'sse');
                    this.resolveTurnFinal(sessionId, info.error ? 'session-error' : 'native-execution-ended');
                }
            }
        }
        if (!acceptedTerminal && projection.outcome && turn && !this.turnFinishedBySession.has(sessionId)
            && !this.subagentToParentSessionMap.has(sessionId)) {
            const tail = messages.at(-1)?.info;
            if (tail?.role === 'assistant' && (tail.finish === 'stop' || tail.error)) {
                // A real final with unproven ancestry is not an empty answer.
                // Keep the owner pending rather than aborting an unrelated turn.
                this.logUiDebug(`EXT: native.final.deferred | sessionId=${sessionId} | messageId=${String(tail.id)} | reason=unproven-final-owner`);
                return;
            }
            turn.terminalError = projection.outcome === 'interrupted' ? 'OpenCode execution was interrupted.'
                : 'OpenCode execution ended without an answer to this message.';
            this.resolveTurnFinal(sessionId, 'session-error');
        }
    }

    private parseModelRef(model?: string): { providerID: string; modelID: string } | undefined {
        if (!model) return undefined;
        const parts = model.split('/');
        if (parts.length < 2) return undefined;
        return { providerID: parts[0], modelID: parts.slice(1).join('/') };
    }

    private connectEventStream(): void {
        this.eventStream.connect();
    }

    private serviceOutageBySession = new Map<string, TurnState | undefined>();

    private reportServiceOutage(owners: Map<string, TurnState | undefined>): boolean {
        this.serviceOutageBySession ??= new Map();
        for (const [sessionId, state] of owners) {
            if (!this.turnFinalWaitersBySession.has(sessionId) || this.turnStateBySession.get(sessionId) !== state) continue;
            if (this.serviceOutageBySession.has(sessionId) && this.serviceOutageBySession.get(sessionId) === state) continue;
            this.serviceOutageBySession.set(sessionId, state);
            this.emitChatEvents([{ type: 'serviceUnavailable', sessionId,
                text: 'OpenCode service is unreachable. The main agent and Supervisor cannot respond; child tasks and processes have unknown status. Automatic restart and overlapping replacement are paused. Inspect service logs and existing processes before explicitly restarting OpenCode.' }]);
            this.logUiDebug(`EXT: service.outage.notice | sessionId=${sessionId} | execution=unknown`);
        }
        return this.turnFinalWaitersBySession.size > 0;
    }

    private reportServiceRecovery(): void {
        for (const [sessionId, state] of this.serviceOutageBySession ?? []) {
            if (this.turnStateBySession.get(sessionId) !== state || !this.turnFinalWaitersBySession.has(sessionId)) continue;
            this.emitChatEvents([{ type: 'serviceRecovered', sessionId,
                text: 'OpenCode connection restored. Task results and process status still require fresh verification.' }]);
        }
        this.serviceOutageBySession?.clear();
    }

    private async handleEventStreamFailure(): Promise<void> {
        if (this.eventStreamFailureInFlight) return;
        this.eventStreamFailureInFlight = true;
        const workspace = this.workspaceRoot;
        const owners = new Map([...this.turnFinalWaitersBySession.keys()].map(id => [id, this.turnStateBySession.get(id)]));
        try {
            const conn = await this.getServerConn(true);
            const health = await this.checkServerHealth(conn.lock.port, conn.lock.password, 1000);
            if (workspace !== this.workspaceRoot) return;
            this.logUiDebug(`EXT: event.fail.health | result=${health}`);
            if (health === 'ok') {
                this.reportServiceRecovery();
                if (this.currentSessionId) {
                    this.scheduleSessionResyncLimited(this.currentSessionId, 'event-stream-fail');
                }
                return;
            }
            if (this.reportServiceOutage(owners)) {
                this.updateServerStatus('error', 'service-unreachable-active-turn');
                return;
            }
            this.triggerImmediateResyncForAwaitingFinals('event-stream-reconnect-fail');
            await this.restartServerFromEventFailure(`health=${health}`);
        } catch (error) {
            if (workspace !== this.workspaceRoot) return;
            this.logUiDebug(`EXT: event.fail.handler | err=${String(error)}`);
            this.updateServerStatus('error', 'event-stream-fail');
            if (this.reportServiceOutage(owners)) return;
            this.triggerImmediateResyncForAwaitingFinals('event-stream-reconnect-fail');
        } finally {
            this.eventStreamFailureInFlight = false;
        }
    }

    private async restartServerFromEventFailure(reason: string): Promise<void> {
        const now = Date.now();
        if (now - this.restartWindowStart > 5 * 60 * 1000) {
            this.restartWindowStart = now;
            this.restartAttemptCount = 0;
        }
        if (now - this.lastRestartAt < this.restartCooldownMs) {
            this.logUiDebug(`EXT: server.restart.skip | reason=cooldown | detail=${reason}`);
            this.updateServerStatus('error', 'restart-cooldown');
            return;
        }
        if (this.restartAttemptCount >= this.maxRestartsPerWindow) {
            this.logUiDebug(`EXT: server.restart.skip | reason=limit | detail=${reason}`);
            this.updateServerStatus('error', 'restart-limit');
            return;
        }
        this.restartAttemptCount += 1;
        this.lastRestartAt = now;
        this.updateServerStatus('reconnecting', 'restart');
        this.logUiDebug(`EXT: server.restart | reason=${reason}`);
        await this.shutdownServer();
        await this.ensureServer();
        this.updateServerStatus('connected', 'restart-success');
        if (this.currentSessionId) {
            this.scheduleSessionResyncLimited(this.currentSessionId, 'event-stream-restart');
        }
    }

    private emitChatEvents(events: ChatEvent[]): void {
        if (!events.length) return;
        for (const event of events) {
            const root = this.nativeBackend && event.sessionId && ['text', 'assistantMessageMeta', 'tool', 'toolPatch', 'files', 'diff'].includes(event.type)
                ? this.currentTurnUserMsgIdBySession.get(event.sessionId) : undefined;
            const ownedEvent = root && !event.foregroundUserMsgId ? { ...event, foregroundUserMsgId: root } : event;
            for (const listener of this.eventListeners) {
                listener(ownedEvent);
            }
        }
    }

    public addChatEventListener(listener: (event: ChatEvent) => void): () => void {
        this.eventListeners.add(listener);
        return () => {
            this.eventListeners.delete(listener);
        };
    }

    private makeFinalMetaDedupeKey(sessionId: string | undefined, messageId: string, completedAt: unknown, finish: unknown): string {
        void completedAt;
        void finish;
        return `${sessionId || ''}|${messageId}|final`;
    }

    private shouldEmitFinalMeta(
        sessionId: string | undefined,
        messageId: string,
        completedAt: unknown,
        finish: unknown,
        source: EventSource
    ): boolean {
        if (!messageId) return false;
        const key = this.makeFinalMetaDedupeKey(sessionId, messageId, completedAt, finish);
        const bucketKey = sessionId || '__global__';
        const seen = this.finalMetaSeenKeysBySession.get(bucketKey) || new Set<string>();
        if (seen.has(key)) {
            this.logUiDebug(`EXT: meta.drop.dup | key=${key} | source=${source}`);
            return false;
        }
        seen.add(key);
        if (seen.size > 1200) {
            seen.clear();
            seen.add(key);
        }
        this.finalMetaSeenKeysBySession.set(bucketKey, seen);
        return true;
    }

    private consumePhaseOnce(sessionId: string | undefined, messageId: string | undefined, phase: string): boolean {
        if (!phase) return false;
        const bucketKey = sessionId || '__global__';
        const scopedId = messageId || '__none__';
        const key = `${bucketKey}|${scopedId}|${phase}`;
        const seen = this.phaseSeenKeysBySession.get(bucketKey) || new Set<string>();
        if (seen.has(key)) return false;
        seen.add(key);
        if (seen.size > 2400) {
            seen.clear();
            seen.add(key);
        }
        this.phaseSeenKeysBySession.set(bucketKey, seen);
        return true;
    }

    private emitAssistantPhase(
        events: ChatEvent[] | undefined,
        params: {
            sessionId?: string;
            messageId?: string;
            parentId?: string;
            source: EventSource;
            lane: EventLane;
            phase: 'assistant_progress' | 'assistant_final_candidate' | 'assistant_final_accepted';
            reason: string;
        }
    ): void {
        const { sessionId, messageId, parentId, source, lane, phase, reason } = params;
        if (!messageId) return;
        if (!this.consumePhaseOnce(sessionId, messageId, `assistant:${phase}`)) return;
        const prev = this.assistantPhaseByMessageId.get(messageId) || 'assistant_progress';
        if (prev === 'assistant_final_accepted' && phase !== 'assistant_final_accepted') {
            this.task1Metrics.falseDoneEvents += 1;
        }
        if (phase === 'assistant_final_candidate') {
            this.assistantFinalCandidateAtByMessageId.set(messageId, Date.now());
        }
        if (phase === 'assistant_final_accepted') {
            const candidateAt = this.assistantFinalCandidateAtByMessageId.get(messageId);
            if (typeof candidateAt === 'number') {
                const latency = Math.max(0, Date.now() - candidateAt);
                this.task1Metrics.finalAcceptLatencyTotalMs += latency;
            }
            this.task1Metrics.finalAcceptCount += 1;
        }
        this.assistantPhaseByMessageId.set(messageId, phase);
        this.logUiDebug(
            `EXT: state.transition | from=${prev} | to=${phase} | reason=${reason} | messageId=${messageId} | parentId=${parentId || 'null'} | lane=${lane} | source=${source} | sessionId=${sessionId || 'null'}`
        );
        const evt: ChatEvent = {
            type: 'assistantPhase',
            sessionId,
            messageId,
            assistantMsgId: messageId,
            parentId,
            phase,
            lane
        };
        if (lane === 'subagent' && sessionId) {
            const parentSessionId = this.getParentSessionForSubagent(sessionId);
            if (parentSessionId) {
                evt.parentSessionId = parentSessionId;
                evt.agentSessionId = sessionId;
                evt.displayTarget = 'agent-lane';
                this.logUiDebug(`[EXT][SUBAGENT_ROUTE] phase=assistantPhase parentSessionId=${parentSessionId} agentSessionId=${sessionId} displayTarget=agent-lane reason=${reason}`);
            } else {
                this.logUiDebug(`[EXT][SUBAGENT_ROUTE_DROP] phase=assistantPhase reason=missing-parent parentSessionId=null agentSessionId=${sessionId} displayTarget=agent-lane`);
            }
        }
        if (events) {
            events.push(evt);
        } else {
            this.emitChatEvents([evt]);
        }
    }

    private isCompletionFinal(info: any): boolean {
        const finish = info?.finish;
        if (typeof finish === 'string') {
            return finish === 'stop';
        }
        return false;
    }

    private hasRunningToolsForMessage(messageId: string | undefined): boolean {
        if (!messageId) return false;
        const count = this.toolRunningByMessageId.get(messageId) || 0;
        return count > 0;
    }

    private getFinalizingMsgId(sessionId: string | undefined): string | undefined {
        if (!sessionId) return undefined;
        return this.finalizingMsgIdBySession.get(sessionId) || this.turnFinalMsgIdBySession.get(sessionId);
    }

    private updateToolStatus(sessionId: string | undefined, callId: string | null, status: string | undefined): { becameTerminal: boolean; hadActiveBefore: boolean; hasActiveAfter: boolean } {
        if (!sessionId || !callId || !status) {
            return { becameTerminal: false, hadActiveBefore: false, hasActiveAfter: false };
        }
        const bucket = this.toolStatusBySession.get(sessionId) || new Map<string, string>();
        const prev = bucket.get(callId);
        const wasActive = prev === 'pending' || prev === 'running';
        const isActive = status === 'pending' || status === 'running';
        const isTerminal = status === 'completed' || status === 'failed' || status === 'cancelled' || status === 'canceled';
        if (isTerminal) {
            bucket.delete(callId);
        } else {
            bucket.set(callId, status);
        }
        if (bucket.size > 0) {
            this.toolStatusBySession.set(sessionId, bucket);
        } else {
            this.toolStatusBySession.delete(sessionId);
        }
        const hasActiveAfter = Array.from(bucket.values()).some((value) => value === 'pending' || value === 'running');
        return { becameTerminal: isTerminal && wasActive, hadActiveBefore: wasActive, hasActiveAfter };
    }

    private hasPendingOrRunningTools(sessionId: string | undefined): boolean {
        if (!sessionId) return false;
        const bucket = this.toolStatusBySession.get(sessionId);
        if (!bucket || bucket.size === 0) return false;
        for (const status of bucket.values()) {
            if (status === 'pending' || status === 'running') return true;
        }
        return false;
    }

    public async fetchModelQuota(model: ModelInfo, force = false): Promise<ModelQuota | null> {
        return this.modelQuotaService.fetch(model, { force });
    }

    private shouldAcceptTurnCompletionFinal(sessionId: string | undefined, info: any): boolean {
        if (!sessionId || !info) return false;
        if (!this.turnStateBySession.has(sessionId)) return false;
        if (this.isCompactionSummaryInfo(info)) {
            this.logUiDebug(`EXT: finalizing.ignore | sessionId=${sessionId} | msgId=${String(info?.id || 'null')} | reason=summary-compaction`);
            return false;
        }
        const expectedAgent = this.expectedMainAgentBySession.get(sessionId);
        const idleReceived = this.sessionIdleReceivedBySession.has(sessionId);
        if (expectedAgent && !idleReceived && typeof info.agent === 'string' && info.agent !== expectedAgent) {
            this.logUiDebug(`EXT: turn.final.skip | reason=agent-mismatch | agent=${info.agent} | expected=${expectedAgent} | sessionId=${sessionId}`);
            return false;
        }
        if (!this.isCompletionFinal(info)) return false;
        const parentId = info?.parentID;
        const msgId = info?.id;
        const acceptedMsgId = this.turnFinalMsgIdBySession.get(sessionId);
        if (acceptedMsgId && msgId && acceptedMsgId === msgId) {
            this.logUiDebug(`EXT: turn.final.skip | sessionId=${sessionId} | msgId=${msgId} | reason=duplicate-final | source=accept-check`);
            return false;
        }
        const lockedMsgId = this.finalizingMsgIdBySession.get(sessionId);
        const currentUser = this.currentTurnUserMsgIdBySession.get(sessionId);
        const isContinuationHiddenControlParent =
            typeof parentId === 'string'
            && this.isHiddenControlUserMsgId(sessionId, parentId)
            && (() => {
                const chain = this.continuationChainsBySession.get(sessionId);
                return chain?.state === 'bootstrap_buffering' || chain?.state === 'continuation_active' || chain?.state === 'revive_armed';
            })();
        if (lockedMsgId && msgId && msgId !== lockedMsgId) {
            this.logUiDebug(`EXT: finalizing.ignore | sessionId=${sessionId} | msgId=${msgId} | reason=not-locked`);
            return false;
        }
        if (!lockedMsgId) {
            this.task1Metrics.parentMismatchChecks += 1;
            if (!this.isAcceptedTurnParent(sessionId, parentId, currentUser, isContinuationHiddenControlParent)) {
                this.task1Metrics.parentMismatchCount += 1;
                this.logUiDebug(`EXT: finalizing.ignore | sessionId=${sessionId} | msgId=${msgId || 'null'} | reason=parent-mismatch`);
                return false;
            }
        }
        if (this.hasRunningToolsForMessage(msgId)) return false;
        return true;
    }

    private isAcceptedTurnParent(
        sessionId: string,
        parentId: unknown,
        currentUser: string | undefined,
        isContinuationHiddenControlParent: boolean
    ): boolean {
        if (typeof parentId !== 'string') return false;
        if (typeof currentUser === 'string' && parentId === currentUser) return true;
        if (isContinuationHiddenControlParent) return true;
        const appendState = this.appendTurnStateBySession.get(sessionId);
        if (!appendState) return false;
        if (parentId === appendState.rootUserMsgId) return true;
        return appendState.appendUserMsgIds.has(parentId);
    }

    private shouldAcceptSubagentCompletionFinal(sessionId: string | undefined, info: any): boolean {
        if (!sessionId || !info) return false;
        if (!this.subagentToParentSessionMap.has(sessionId)) return false;
        if (this.isCompactionSummaryInfo(info)) return false;
        if (!this.isCompletionFinal(info)) return false;
        const parentId = typeof info?.parentID === 'string' ? info.parentID : '';
        if (!parentId.startsWith('msg_')) return false;
        const currentUser = this.currentTurnUserMsgIdBySession.get(sessionId);
        const pendingUser = this.pendingUserMsgIdBySession.get(sessionId);
        this.task1Metrics.parentMismatchChecks += 1;
        if (currentUser && parentId !== currentUser) {
            this.task1Metrics.parentMismatchCount += 1;
            return false;
        }
        if (!currentUser && pendingUser && parentId !== pendingUser) {
            this.task1Metrics.parentMismatchCount += 1;
            return false;
        }
        const msgId = typeof info?.id === 'string' ? info.id : undefined;
        if (this.hasRunningToolsForMessage(msgId)) return false;
        return true;
    }

    private maybeBackfillTurnUserAnchor(sessionId: string | undefined, info: any): boolean {
        if (!sessionId || !info) return false;
        if (!this.turnStateBySession.has(sessionId)) return false;
        if (!this.isCompletionFinal(info)) return false;
        const parentId = info?.parentID;
        if (typeof parentId !== 'string' || !parentId.startsWith('msg_')) return false;
        const currentUser = this.currentTurnUserMsgIdBySession.get(sessionId);
        if (currentUser) {
            if (currentUser !== parentId) {
                this.logUiDebug(`EXT: turn.anchor.backfill.skip | reason=conflict | sessionId=${sessionId} | current=${currentUser} | parent=${parentId}`);
            }
            return false;
        }
        const pendingUser = this.pendingUserMsgIdBySession.get(sessionId);
        if (pendingUser && pendingUser !== parentId) {
            this.logUiDebug(`EXT: turn.anchor.backfill.skip | reason=pending-mismatch | sessionId=${sessionId} | pending=${pendingUser} | parent=${parentId}`);
            return false;
        }
        const createdAt = info?.time?.created;
        const startedAt = this.currentTurnStartedAtBySession.get(sessionId);
        if (typeof startedAt === 'number' && typeof createdAt === 'number') {
            if (createdAt < startedAt - this.finalBackfillDeltaMs) {
                this.logUiDebug(`EXT: turn.anchor.backfill.skip | reason=too-early | sessionId=${sessionId} | createdAt=${createdAt} | startedAt=${startedAt}`);
                return false;
            }
        }
        this.setCurrentTurnUserMsgId(sessionId, parentId, 'final-backfill');
        this.logUiDebug(`EXT: turn.anchor.backfill.accept | sessionId=${sessionId} | parent=${parentId}`);
        return true;
    }

    private getSessionIdFromEvent(type: string, props: any): string | undefined {
        if (type === 'message.updated') {
            const sessionId = props?.info?.sessionID;
            return typeof sessionId === 'string' ? sessionId : undefined;
        }
        if (type === 'message.part.updated') {
            const sessionId = props?.part?.sessionID;
            return typeof sessionId === 'string' ? sessionId : undefined;
        }
        if (type === 'session.status' || type === 'session.diff' || type === 'session.error') {
            const sessionId = props?.sessionID;
            return typeof sessionId === 'string' ? sessionId : undefined;
        }
        return undefined;
    }

    private classifyEventLane(sessionId: string | undefined): EventLane {
        if (!sessionId) return 'unknown';
        if (this.subagentToParentSessionMap.has(sessionId)) return 'subagent';
        if (this.turnStateBySession.has(sessionId)) return 'main';
        if (sessionId === this.currentSessionId) {
            this.logUiDebug(`[EXT][SUBAGENT_ROUTE_DROP] phase=classify reason=current-session-fallback-disabled parentSessionId=null agentSessionId=${sessionId} displayTarget=parent`);
        }
        return 'unknown';
    }

    private normalizeEvent(type: string, props: any, source: EventSource): NormalizedEvent {
        const info = props?.info || {};
        const part = props?.part || {};
        const sessionId = this.getSessionIdFromEvent(type, props);
        const fromMessageUpdated = type === 'message.updated';
        const messageId = fromMessageUpdated
            ? (typeof info?.id === 'string' ? info.id : undefined)
            : (typeof part?.messageID === 'string' ? part.messageID : undefined);
        const role = fromMessageUpdated ? (typeof info?.role === 'string' ? info.role : undefined) : undefined;
        const parentId = fromMessageUpdated ? (typeof info?.parentID === 'string' ? info.parentID : undefined) : undefined;
        const finish = fromMessageUpdated ? (typeof info?.finish === 'string' ? info.finish : undefined) : undefined;
        const completedAt = fromMessageUpdated && typeof info?.time?.completed === 'number' ? info.time.completed : undefined;
        const partType = typeof part?.type === 'string' ? part.type : undefined;
        const toolState = typeof part?.state?.status === 'string'
            ? part.state.status
            : (typeof part?.status === 'string' ? part.status : undefined);
        return {
            type,
            sessionId,
            messageId,
            role,
            parentId,
            finish,
            completedAt,
            partType,
            toolState,
            source,
            ts: Date.now(),
            lane: this.classifyEventLane(sessionId)
        };
    }

    private handleServerEvent(payload: string, source: EventSource = 'sse'): void {
        let parsed: any;
        try {
            parsed = JSON.parse(payload);
        } catch {
            return;
        }
        if (this.nativeEvents && source === 'sse') {
            try { this.nativeEvents.receive(decodeV2Event(parsed)); }
            catch (error) { this.logUiDebug(`EXT: native.event.invalid | error=${String(error)}`); }
            return;
        }
        const type = parsed?.type as string;
        const props = parsed?.properties || {};
        const sessionId = this.getSessionIdFromEvent(type, props);
        const observedAt = Date.now();
        if (this.supervisorIngress && sessionId && source === 'sse') {
            const messageId = type === 'message.updated' ? props?.info?.id
                : type === 'message.part.updated' || type === 'message.part.delta' ? (props?.part?.messageID || props?.messageID) : undefined;
            void this.supervisorIngress.route(sessionId, typeof messageId === 'string' ? messageId : undefined,
                async () => {
                    const activity = await this.supervisorAssistantObserver?.observe(type, props, observedAt);
                    if (activity) {
                        if (!this.supervisorActivityHandler) throw new Error('Supervisor round handler unavailable');
                        const decision = await this.supervisorActivityHandler(activity);
                        if (decision === 'drop') return;
                        if (decision === 'start') this.handleClassifiedServerEvent('message.updated', { info: activity.assistantInfo }, source, payload.length);
                    }
                    const trustedParent = typeof messageId === 'string' ? this.supervisorAssistantObserver?.sourceFor(sessionId, messageId) : undefined;
                    if (trustedParent && this.supervisorMessageGuard && !this.supervisorMessageGuard(trustedParent)) return;
                    this.handleClassifiedServerEvent(type, props, source, payload.length);
                });
            return;
        }
        this.handleClassifiedServerEvent(type, props, source, payload.length);
    }

    private handleClassifiedServerEvent(type: string, props: any, source: EventSource, payloadLength: number): void {
        if (source === 'sse') {
            const sessionId = this.getSessionIdFromEvent(type, props);
            if (sessionId) {
                this.lastSseAtBySession.set(sessionId, Date.now());
                this.maybeRecoverSseFromResyncBySessionEvent(sessionId, `event:${type}`);
                this.resetRescueTimer(sessionId);
            }
        }
        if (source === 'sse' && this.shouldLogAssistantSse(type, props)) {
            const diagnostic = this.assistantSseDiagnostics.summarize(type, props, payloadLength);
            if (diagnostic) {
                OpenCodeClient.outputChannel.appendLine(diagnostic);
            }
        }
        const events = this.mapServerEventToChatEvents(type, props, source);
        this.emitChatEvents(events);
    }

    private formatToolStatus(part: any): string | null {
        const tool = part?.tool;
        const input = part?.state?.input || {};
        const rawPath = input.filePath || input.path || input.file || '';
        const fileName = typeof rawPath === 'string' && rawPath
            ? path.basename(rawPath)
            : '';
        if (!tool) return null;
        switch (tool) {
            case 'write':
                return fileName ? `Writing: ${fileName}` : 'Writing file...';
            case 'edit':
                return fileName ? `Editing: ${fileName}` : 'Editing file...';
            case 'read':
                return fileName ? `Reading: ${fileName}` : 'Reading file...';
            case 'apply_patch':
            case 'patch':
            case 'patch':
                return fileName ? `Applying patch: ${fileName}` : 'Applying patch...';
            case 'bash':
                return 'Running command...';
            case 'grep':
                return 'Searching...';
            case 'glob':
                return 'Finding files...';
            default:
                if (typeof tool === 'string' && tool.startsWith('lsp_')) return 'Language server...';
                if (typeof tool === 'string' && tool.startsWith('ast_grep')) return 'AST search...';
                return typeof tool === 'string' && tool ? `Running: ${tool}` : null;
        }
    }

    private shouldLogAssistantSse(type: string, props: any): boolean {
        if (type === 'message.part.updated') {
            const part = props?.part || {};
            if (part?.type === 'text' || part?.type === 'tool' || part?.type === 'diff' || part?.type === 'patch') {
                return true;
            }
            return false;
        }
        if (type === 'message.updated') {
            return props?.info?.role === 'assistant';
        }
        return false;
    }

    private extractTextPayload(value: unknown, depth = 0): string {
        if (typeof value === 'string') {
            return value;
        }
        if (!value || typeof value !== 'object' || depth > 2) {
            return '';
        }
        const node = value as Record<string, unknown>;
        const candidates: unknown[] = [
            node.text,
            node.value,
            node.delta,
            node.chunk,
            node.content,
            node.part,
            node.message,
        ];
        for (const candidate of candidates) {
            const extracted = this.extractTextPayload(candidate, depth + 1);
            if (typeof extracted === 'string' && extracted.length > 0) {
                return extracted;
            }
        }
        return '';
    }

    private resolveBackgroundPulseTarget(sessionId: string, lane: EventLane, messageId?: string): { targetSessionId: string; parentSessionId: string; agentSessionId?: string; anchorAssistantId: string | undefined; displayTarget: 'parent'; promptScoped: boolean } | undefined {
        const mappedParent = this.stablePulseRootSessionBySubagent.get(sessionId)
            || this.subagentToParentSessionMap.get(sessionId);
        const isKnownSubagent = lane === 'subagent' || this.subagentToParentSessionMap.has(sessionId) || this.stablePulseRootSessionBySubagent.has(sessionId);
        if (isKnownSubagent && !mappedParent) {
            this.logUiDebug(`[EXT][SUBAGENT_ROUTE_DROP] phase=pulse reason=missing-parent parentSessionId=null agentSessionId=${sessionId} displayTarget=parent`);
            return undefined;
        }
        if (!mappedParent && lane === 'unknown') {
            this.logUiDebug(`[EXT][SUBAGENT_ROUTE_DROP] phase=pulse reason=unknown-session-parent parentSessionId=null agentSessionId=${sessionId} displayTarget=parent`);
            return undefined;
        }
        const targetSessionId = mappedParent || sessionId;
        const nativeRoot = this.nativeBackend ? (mappedParent ? this.backgroundReader.reportRoot(targetSessionId,sessionId)
            : messageId ? this.backgroundReader.messageRoot(targetSessionId,messageId) : undefined) : undefined;
        const nativeAnchor = nativeRoot && nativeRoot !== 'unknown' ? this.backgroundReader.pendingScope(targetSessionId,nativeRoot)?.anchorId : undefined;
        const anchorAssistantId = this.nativeBackend ? nativeAnchor : (this.postFinalWatchStateBySession.get(targetSessionId)?.ownerMsgId
            || this.turnFinalMsgIdBySession.get(targetSessionId)
            || this.finalizingMsgIdBySession.get(targetSessionId)
            || this.currentTurnAssistantMsgIdBySession.get(targetSessionId)
            || this.turnStateBySession.get(targetSessionId)?.assistantMsgId
            || undefined);
        const route = {
            targetSessionId,
            parentSessionId: targetSessionId,
            agentSessionId: mappedParent ? sessionId : undefined,
            anchorAssistantId,
            promptScoped: !!this.nativeBackend,
            displayTarget: 'parent' as const
        };
        this.logUiDebug(`[EXT][SUBAGENT_ROUTE] phase=pulse parentSessionId=${route.parentSessionId} agentSessionId=${route.agentSessionId || 'null'} displayTarget=parent reason=resolved`);
        return route;
    }

    private mapServerEventToChatEvents(type: string, props: any, source: EventSource = 'sse'): ChatEvent[] {
        return mapServerEventToChatEvents(this, type, props, source);
    }

    private getPendingAssistantTmpKey(sessionId: string | undefined): string | undefined {
        if (!sessionId) return undefined;
        return this.turnStateBySession.get(sessionId)?.pendingAssistantTmpKey;
    }

    private scheduleSessionResync(sessionId: string): void {
        this.scheduleSessionResyncLimited(sessionId, 'idle');
    }

    private extractToolCallId(part: any): string | null {
        const callId = part?.callID || part?.callId || part?.call_id || part?.call?.id || part?.call?.callID || part?.id;
        if (typeof callId === 'string' && callId.trim().length) return callId.trim();
        return null;
    }

    private extractToolRequestId(part: any): string | undefined {
        const raw =
            part?.requestID
            ?? part?.requestId
            ?? part?.controlID
            ?? part?.controlId
            ?? part?.state?.input?.requestID
            ?? part?.state?.input?.requestId
            ?? part?.state?.input?.controlID
            ?? part?.state?.input?.controlId
            ?? part?.metadata?.requestID
            ?? part?.metadata?.requestId
            ?? part?.metadata?.openai?.itemId;
        if (typeof raw !== 'string') return undefined;
        const trimmed = raw.trim();
        return trimmed || undefined;
    }

    private normalizeQuestionText(value: any): string | null {
        if (typeof value !== 'string') return null;
        const trimmed = value.trim();
        return trimmed.length ? trimmed : null;
    }

    private normalizeQuestionOptions(rawOptions: any): QuestionOverlayOption[] {
        if (!Array.isArray(rawOptions)) return [];
        const options: QuestionOverlayOption[] = [];
        for (const option of rawOptions) {
            if (!option || typeof option !== 'object') continue;
            const rawId = option.id ?? option.value ?? option.key ?? option.label ?? option.text;
            const rawLabel = option.label ?? option.text ?? option.title ?? option.value ?? option.id;
            const id = this.normalizeQuestionText(rawId);
            const label = this.normalizeQuestionText(rawLabel);
            if (!id || !label) continue;
            options.push({ id, label });
        }
        return options;
    }

    private extractQuestionOverlayPart(part: any): QuestionOverlayPayload | null {
        const toolName = typeof part?.toolName === 'string'
            ? part.toolName
            : (typeof part?.tool === 'string'
                ? part.tool
                : (typeof part?.name === 'string' ? part.name : ''));
        if (toolName !== 'question') return null;

        const status = part?.status ?? part?.state?.status ?? part?.state;
        if (status !== 'running') return null;

        const callId = this.extractToolCallId(part);
        if (!callId) return null;

        const input = part?.state?.input ?? part?.input ?? {};
        const candidates = Array.isArray(input?.questions)
            ? input.questions
            : (input?.question ? [input.question] : (Array.isArray(part?.questions) ? part.questions : (part?.question ? [part.question] : [])));

        const normalizedQuestions: Array<{ title: string; prompt: string; options: QuestionOverlayOption[]; multiple?: boolean }> = [];
        for (const question of candidates) {
            const title = this.normalizeQuestionText(
                question?.title
                ?? question?.header
                ?? question?.name
                ?? question?.label
            );
            const prompt = this.normalizeQuestionText(
                question?.prompt
                ?? question?.question
                ?? question?.text
                ?? question?.description
            );
            const rawOptions = question?.options ?? question?.choices;
            const options = this.normalizeQuestionOptions(rawOptions);
            if (!title || !prompt || !options.length) continue;
            const multiple = question?.multiple === true;
            normalizedQuestions.push({ title, prompt, options, multiple });
        }

        if (!normalizedQuestions.length) {
            const fallbackTitle = this.normalizeQuestionText(part?.header ?? part?.title);
            const fallbackPrompt = this.normalizeQuestionText(part?.questionText ?? part?.prompt ?? part?.text);
            const fallbackOptions = this.normalizeQuestionOptions(input?.options ?? input?.choices ?? part?.options ?? part?.choices);
            if (!fallbackTitle || !fallbackPrompt || !fallbackOptions.length) return null;
            normalizedQuestions.push({ title: fallbackTitle, prompt: fallbackPrompt, options: fallbackOptions, multiple: false });
        }

        const first = normalizedQuestions[0];
        const title = first.title;
        const prompt = first.prompt;
        const options = first.options;

        const requestId = this.extractToolRequestId(part);
        return { callId, requestId, title, prompt, options, questions: normalizedQuestions };
    }

    private rememberPendingQuestion(sessionId: string, payload: QuestionOverlayPayload): void {
        const bucket = this.pendingQuestionsBySession.get(sessionId) || new Map<string, PendingQuestionControl>();
        bucket.set(payload.callId, {
            callId: payload.callId,
            requestId: payload.requestId,
            title: payload.title,
            prompt: payload.prompt,
            options: payload.options,
            questions: Array.isArray(payload.questions) && payload.questions.length
                ? payload.questions
                : [{ title: payload.title, prompt: payload.prompt, options: payload.options, multiple: false }]
        });
        if (bucket.size > 200) {
            const firstKey = bucket.keys().next().value;
            if (firstKey) bucket.delete(firstKey);
        }
        this.pendingQuestionsBySession.set(sessionId, bucket);
        const pendingIds = this.pendingQuestionCallIdsBySession.get(sessionId) || new Set<string>();
        pendingIds.add(payload.callId);
        this.pendingQuestionCallIdsBySession.set(sessionId, pendingIds);
        this.syncInteractiveProcessingPause(sessionId, 'question-added');
        if (this.isNonFinalResyncTakeover(sessionId)) {
            this.logUiDebug(`EXT: resync.loop.pause | sessionId=${sessionId} | reason=interactive-question`);
            this.stopNonFinalResyncLoop(sessionId, 'interactive-question');
        }
        if (this.turnFinalAtBySession.has(sessionId) && !this.turnFinalResolvedBySession.has(sessionId)) {
            this.logUiDebug(`EXT: rescue.pause | sessionId=${sessionId} | reason=interactive-question`);
            this.stopRescueWatchdog(sessionId, 'interactive-question');
        }
    }

    private getPendingQuestion(sessionId: string, callId: string): PendingQuestionControl | undefined {
        return this.pendingQuestionsBySession.get(sessionId)?.get(callId);
    }

    private clearPendingQuestion(sessionId: string, callId: string): void {
        const hadBlocker = this.hasInteractiveBlocker(sessionId);
        let removed = false;
        const bucket = this.pendingQuestionsBySession.get(sessionId);
        if (bucket) {
            removed = bucket.delete(callId) || removed;
            if (!bucket.size) {
                this.pendingQuestionsBySession.delete(sessionId);
            }
        }
        const pendingIds = this.pendingQuestionCallIdsBySession.get(sessionId);
        if (pendingIds) {
            removed = pendingIds.delete(callId) || removed;
            if (!pendingIds.size) {
                this.pendingQuestionCallIdsBySession.delete(sessionId);
            }
        }
        if (removed && hadBlocker && !this.hasInteractiveBlocker(sessionId)) {
            this.resumeRescueIfInteractiveCleared(sessionId, 'question-cleared');
        }
        this.syncInteractiveProcessingPause(sessionId, 'question-cleared');
    }

    private rememberPendingPermission(sessionId: string, permissionId: string): void {
        if (!sessionId || !permissionId) return;
        const pending = this.pendingPermissionIdsBySession.get(sessionId) || new Set<string>();
        pending.add(permissionId);
        this.pendingPermissionIdsBySession.set(sessionId, pending);
        this.syncInteractiveProcessingPause(sessionId, 'permission-added');
        if (this.isNonFinalResyncTakeover(sessionId)) {
            this.logUiDebug(`EXT: resync.loop.pause | sessionId=${sessionId} | reason=interactive-permission`);
            this.stopNonFinalResyncLoop(sessionId, 'interactive-permission');
        }
        if (this.turnFinalAtBySession.has(sessionId) && !this.turnFinalResolvedBySession.has(sessionId)) {
            this.logUiDebug(`EXT: rescue.pause | sessionId=${sessionId} | reason=interactive-permission`);
            this.stopRescueWatchdog(sessionId, 'interactive-permission');
        }
    }

    private clearPendingPermission(sessionId: string, permissionId: string): void {
        if (!sessionId || !permissionId) return;
        const hadBlocker = this.hasInteractiveBlocker(sessionId);
        const pending = this.pendingPermissionIdsBySession.get(sessionId);
        if (!pending) {
            this.syncInteractiveProcessingPause(sessionId, 'permission-cleared-missing-state');
            return;
        }
        const removed = pending.delete(permissionId);
        if (!pending.size) {
            this.pendingPermissionIdsBySession.delete(sessionId);
        }
        if (removed && hadBlocker && !this.hasInteractiveBlocker(sessionId)) {
            this.resumeRescueIfInteractiveCleared(sessionId, 'permission-cleared');
        }
        this.syncInteractiveProcessingPause(sessionId, 'permission-cleared');
    }

    private hasInteractiveBlocker(sessionId: string): boolean {
        if (!sessionId) return false;
        const questionCount = this.pendingQuestionCallIdsBySession.get(sessionId)?.size || 0;
        const permissionCount = this.pendingPermissionIdsBySession.get(sessionId)?.size || 0;
        return questionCount > 0 || permissionCount > 0;
    }

    private syncInteractiveProcessingPause(sessionId: string, reason: string, now = Date.now()): void {
        if (!sessionId || !this.currentTurnStartedAtBySession.has(sessionId)) return;
        if (this.hasInteractiveBlocker(sessionId)) {
            if (!this.turnProcessingPausedAtBySession.has(sessionId)) {
                this.turnProcessingPausedAtBySession.set(sessionId, now);
                this.logUiDebug(`EXT: processing-time.pause | sessionId=${sessionId} | reason=${reason}`);
            }
            return;
        }
        const pausedAt = this.turnProcessingPausedAtBySession.get(sessionId);
        if (typeof pausedAt !== 'number') return;
        const accumulated = this.getCurrentTurnProcessingPausedMs(sessionId) + Math.max(0, now - pausedAt);
        this.turnProcessingPausedMsBySession.set(sessionId, accumulated);
        this.turnProcessingPausedAtBySession.delete(sessionId);
        this.logUiDebug(`EXT: processing-time.resume | sessionId=${sessionId} | reason=${reason} | pausedMs=${accumulated}`);
    }

    private resumeRescueIfInteractiveCleared(sessionId: string, reason: string): void {
        if (!sessionId) return;
        if (this.hasInteractiveBlocker(sessionId)) return;
        if (this.isNonFinalResyncTakeover(sessionId)) {
            this.logUiDebug(`EXT: resync.loop.resume | sessionId=${sessionId} | reason=${reason}`);
            this.armNonFinalResyncLoop(sessionId, `resume:${reason}`);
        }
        if (this.turnFinalResolvedBySession.has(sessionId)) return;
        // The watchdog may have fired while a different prompt's interaction
        // was blocking this session, before any terminal event was accepted.
        if (this.nativeBackend && !this.turnFinalAtBySession.has(sessionId) && this.turnFinalWaitersBySession.has(sessionId)) {
            this.startRescueTimer(sessionId);
            void this.reconcileNativeExecution(sessionId, undefined, true).catch(error =>
                this.logUiDebug(`EXT: native.resync.failed | sessionId=${sessionId} | error=${String(error)}`));
            return;
        }
        if (!this.turnFinalAtBySession.has(sessionId)) return;
        const now = Date.now();
        const last = this.rescueResumeAtBySession.get(sessionId) || 0;
        if (now - last < 500) return;
        this.rescueResumeAtBySession.set(sessionId, now);
        this.logUiDebug(`EXT: rescue.resume | sessionId=${sessionId} | reason=${reason}`);
        this.startRescueTimer(sessionId);
    }

    private isAutoResumePromptText(text: unknown): boolean {
        if (typeof text !== 'string') return false;
        return text.trimStart().startsWith('[OC_UI_AUTORESUME');
    }

    private buildProgressKey(sessionId: string, newestObservedMsgId?: string): string {
        const observed = newestObservedMsgId || this.lastObservedMsgIdBySession.get(sessionId) || '';
        const finalMsgId = this.getFinalizingMsgId(sessionId) || this.currentTurnAssistantMsgIdBySession.get(sessionId) || '';
        const finalLen = finalMsgId ? (this.assistantTextLengths.get(finalMsgId) || 0) : 0;
        return `${observed}|${finalMsgId}|${finalLen}`;
    }

    private markSessionProgress(sessionId: string | undefined, reason: string, newestObservedMsgId?: string): void {
        if (!sessionId) return;
        const now = Date.now();
        const key = this.buildProgressKey(sessionId, newestObservedMsgId);
        const prev = this.lastProgressKeyBySession.get(sessionId);
        if (prev && prev === key) return;
        const hadWarn = this.stallWarnedBySession.has(sessionId);
        this.lastProgressKeyBySession.set(sessionId, key);
        this.lastProgressAtBySession.set(sessionId, now);
        this.noProgressEpochsBySession.set(sessionId, 0);
        this.noProgressSinceBySession.delete(sessionId);
        this.stallWarnedBySession.delete(sessionId);
        if (hadWarn) {
            this.emitChatEvents([{ type: 'autoResumeStallClear', sessionId }]);
        }
        this.logUiDebug(`EXT: progress.mark | sessionId=${sessionId} | reason=${reason} | key=${key}`);
    }

    private pauseResyncStallTracking(sessionId: string, reason: string, progressKey?: string): void {
        if (!sessionId) return;
        const now = Date.now();
        const hadWarn = this.stallWarnedBySession.has(sessionId);
        if (progressKey) {
            this.lastProgressKeyBySession.set(sessionId, progressKey);
        }
        this.lastProgressAtBySession.set(sessionId, now);
        this.noProgressEpochsBySession.set(sessionId, 0);
        this.noProgressSinceBySession.delete(sessionId);
        this.stallWarnedBySession.delete(sessionId);
        if (hadWarn) {
            this.emitChatEvents([{ type: 'autoResumeStallClear', sessionId }]);
        }
        this.logUiDebug(`EXT: stall.pause | sessionId=${sessionId} | reason=${reason}`);
    }

    private async sendAutoResumePrompt(sessionId: string): Promise<boolean> {
        if (!sessionId) return false;
        try {
            const agentMode = this.expectedMainAgentBySession.get(sessionId) || 'plan';
            const payload: any = {
                parts: [{ type: 'text', text: this.autoResumePrompt }],
                agent: agentMode
            };
            await this.requestJson('POST', `/session/${sessionId}/prompt_async`, payload);
            this.awaitingAutoResumeUserAnchorBySession.add(sessionId);
            this.logUiDebug(`EXT: autoresume.sent | sessionId=${sessionId} | agent=${agentMode}`);
            return true;
        } catch (error) {
            this.logUiDebug(`EXT: autoresume.result | sessionId=${sessionId} | success=false | err=${String(error)}`);
            return false;
        }
    }

    private async updateResyncStallState(
        sessionId: string,
        summary: { replayedFinal: number; replayedTools: number; newestObservedMsgId?: string },
        reason: string
    ): Promise<void> {
        if (!sessionId) return;
        if (!this.turnStateBySession.has(sessionId)) return;
        if ((this.turnRecoveryModeBySession.get(sessionId) || 'sse') !== 'resync') return;
        if (this.turnFinalResolvedBySession.has(sessionId)) return;

        const newestObserved = summary.newestObservedMsgId || this.lastObservedMsgIdBySession.get(sessionId) || '';
        const progressKey = this.buildProgressKey(sessionId, newestObserved);
        const prevKey = this.lastProgressKeyBySession.get(sessionId);
        const progressedByReplay = summary.replayedFinal > 0 || summary.replayedTools > 0;
        const progressedByKey = !!prevKey && prevKey !== progressKey;
        if (progressedByReplay || progressedByKey) {
            this.markSessionProgress(sessionId, `resync:${reason}`, newestObserved);
            return;
        }

        const hasRunningTools = this.hasPendingOrRunningTools(sessionId);
        const hasBlocker = this.hasInteractiveBlocker(sessionId);
        const now = Date.now();
        const lastProgressAt = this.lastProgressAtBySession.get(sessionId) || now;
        const stallMs = now - lastProgressAt;
        if (hasBlocker) {
            const pauseReason = hasRunningTools ? 'interactive-blocker+tool-running' : 'interactive-blocker';
            this.pauseResyncStallTracking(sessionId, pauseReason, progressKey);
            return;
        }
        if (hasRunningTools && stallMs < this.toolRunningAutoResumeMs) {
            this.pauseResyncStallTracking(sessionId, 'tool-running', progressKey);
            return;
        }

        if (!this.noProgressSinceBySession.has(sessionId)) {
            this.noProgressSinceBySession.set(sessionId, now);
        }
        const epochs = (this.noProgressEpochsBySession.get(sessionId) || 0) + 1;
        this.noProgressEpochsBySession.set(sessionId, epochs);
        if (!this.lastProgressAtBySession.has(sessionId)) {
            this.lastProgressAtBySession.set(sessionId, now);
        }
        if (!this.lastProgressKeyBySession.has(sessionId)) {
            this.lastProgressKeyBySession.set(sessionId, progressKey);
        }

        if (stallMs >= this.autoResumeWarnMs && !this.stallWarnedBySession.has(sessionId)) {
            this.stallWarnedBySession.add(sessionId);
            this.emitChatEvents([
                {
                    type: 'autoResumeStallWarn',
                    sessionId,
                    text: 'This session may be stuck. Please reload the extension and continue.'
                }
            ]);
            this.logUiDebug(`EXT: stall.warn | sessionId=${sessionId} | stallMs=${stallMs}`);
        }

        if (epochs < this.autoResumeEpochThreshold || stallMs < this.autoResumeStallMs) {
            return;
        }

        const autoresumeCount = this.autoResumeCountBySession.get(sessionId) || 0;
        if (autoresumeCount >= 1) {
            if (autoresumeCount >= 2) return;
            this.autoResumeCountBySession.set(sessionId, 2);
            this.emitChatEvents([
                {
                    type: 'autoResumeHardStop',
                    sessionId,
                    title: 'Session may be stuck',
                    text: 'This session appears to be unresponsive. Please reload the extension and continue.',
                    actionLabel: 'Reload Window',
                    secondaryActionLabel: 'Keep waiting'
                }
            ]);
            this.logUiDebug(`EXT: autoresume.hardstop | sessionId=${sessionId} | action=cancel+reload-card | epochs=${epochs} | stallMs=${stallMs}`);
            return;
        }

        this.logUiDebug(`EXT: autoresume.trigger | sessionId=${sessionId} | reason=no-progress | epochs=${epochs} | stallMs=${stallMs}`);
        const sent = await this.sendAutoResumePrompt(sessionId);
        if (sent) {
            this.autoResumeCountBySession.set(sessionId, 1);
            this.logUiDebug(`EXT: autoresume.result | sessionId=${sessionId} | success=true`);
        }
    }

    private scheduleSessionResyncLimited(sessionId: string, reason: string): void {
        if (this.nativeBackend) {
            void this.reconcileNativeExecution(sessionId).catch(error => this.logUiDebug(`EXT: native.resync.failed | sessionId=${sessionId} | error=${String(error)}`));
            return;
        }
        if (reason === 'idle') {
            const turnSettled = this.turnFinalResolvedBySession.has(sessionId);
            const cleanState = !this.hasPendingOrRunningTools(sessionId)
                && !this.hasInteractiveBlocker(sessionId)
                && !this.hasPendingTurnChanges(sessionId)
                && !this.hasActiveTurnWrites(sessionId);
            if (turnSettled && cleanState) {
                this.logUiDebug(`EXT: resyncLimited.skip | reason=idle-post-settle-clean | sessionId=${sessionId}`);
                return;
            }
        }
        const now = Date.now();
        const cooldownUntil = this.resyncCooldownUntilBySession.get(sessionId) || 0;
        if (now < cooldownUntil) {
            this.logUiDebug(`EXT: resyncLimited.skip | reason=cooldown | sessionId=${sessionId}`);
            return;
        }
        if (this.resyncInFlightBySession.has(sessionId)) {
            this.logUiDebug(`EXT: resyncLimited.skip | reason=inflight | sessionId=${sessionId}`);
            return;
        }

        const startedAt = Date.now();
        const resyncEpoch = this.turnStateBySession.has(sessionId)
            ? this.beginResyncRecovery(sessionId, `limited:${reason}`)
            : undefined;
        this.task1Metrics.resyncRecoveryAttempts += 1;
        this.logUiDebug(`EXT: resyncLimited.start | sessionId=${sessionId} | reason=${reason}${typeof resyncEpoch === 'number' ? ` | epoch=${resyncEpoch}` : ''}`);
        const task = this.resyncLimited(sessionId, resyncEpoch)
            .then(async (summary) => {
                const elapsedMs = Date.now() - startedAt;
                if (summary.replayedFinal > 0) {
                    this.task1Metrics.resyncRecoverySuccess += 1;
                }
                this.logUiDebug(
                    `EXT: resyncLimited.done | sessionId=${sessionId}${typeof resyncEpoch === 'number' ? ` | epoch=${resyncEpoch}` : ''} | replayedFinal=${summary.replayedFinal} | replayedTools=${summary.replayedTools} | elapsedMs=${elapsedMs}`
                );
                await this.updateResyncStallState(sessionId, summary, `limited:${reason}`);
            })
            .catch((error) => {
                this.logUiDebug(`EXT: resyncLimited.fail | sessionId=${sessionId}${typeof resyncEpoch === 'number' ? ` | epoch=${resyncEpoch}` : ''} | err=${String(error)}`);
            })
            .finally(() => {
                this.resyncInFlightBySession.delete(sessionId);
                this.resyncCooldownUntilBySession.set(sessionId, Date.now() + this.resyncCooldownMs);
                this.armNonFinalResyncLoop(sessionId, `post-limited:${reason}`);
            });

        this.resyncInFlightBySession.set(sessionId, task);
    }

    private async resyncForChatResolve(sessionId: string, reason = 'resolve'): Promise<void> {
        if (!sessionId) return;
        // V2 recovery needs execution outcomes and synthetic ancestry, not the
        // V1 per-message finish scan (which can omit a notification continuation).
        if (this.nativeBackend) { await this.reconcileNativeExecution(sessionId); return; }

        const rootSessionId = this.subagentToParentSessionMap.get(sessionId) || sessionId;
        const targetSessionIds = this.groupedResyncActivityEnabled
            ? this.getRelatedSessionIds(rootSessionId)
            : [sessionId];

        if (this.groupedResyncActivityEnabled) {
            this.logUiDebug(
                `EXT: resync.group.activity | rootSessionId=${rootSessionId} | targetSessionId=${sessionId} | reason=${reason} | source=resync | targetCount=${targetSessionIds.length}`
            );
        }

        for (const targetSessionId of targetSessionIds) {
            if (!targetSessionId) continue;
            let blockedBySubagent = false;
            if (!this.subagentToParentSessionMap.has(targetSessionId)) {
                const subagents = Array.from(this.subagentToParentSessionMap.entries())
                    .filter(([, parentId]) => parentId === targetSessionId)
                    .map(([subId]) => subId);
                for (const subId of subagents) {
                    if (this.resyncInFlightBySession.has(subId)) {
                        const blockRootId = this.subagentToParentSessionMap.get(targetSessionId) || targetSessionId;
                        this.logUiDebug(
                            `EXT: resync.root.recover.blocked | rootSessionId=${blockRootId} | targetSessionId=${targetSessionId} | reason=subagent-resync-active | source=resync`
                        );
                        blockedBySubagent = true;
                        break;
                    }
                }
            }
            if (blockedBySubagent) {
                continue;
            }

            const inflight = this.resyncInFlightBySession.get(targetSessionId);
            if (inflight) {
                await inflight.catch(() => undefined);
                continue;
            }

            const resyncEpoch = this.beginResyncRecovery(targetSessionId, reason);
            const startedAt = Date.now();
            if (this.groupedResyncActivityEnabled) {
                this.logUiDebug(
                    `EXT: resync.group.activity | rootSessionId=${rootSessionId} | targetSessionId=${targetSessionId} | reason=${reason} | source=resync`
                );
            }
            this.task1Metrics.resyncRecoveryAttempts += 1;
            this.logUiDebug(`EXT: resyncResolve.start | sessionId=${targetSessionId} | epoch=${resyncEpoch}`);
            const task = this.resyncLimited(targetSessionId, resyncEpoch)
                .then(async (summary) => {
                    const elapsedMs = Date.now() - startedAt;
                    if (summary.replayedFinal > 0) {
                        this.task1Metrics.resyncRecoverySuccess += 1;
                    }
                    this.logUiDebug(
                        `EXT: resyncResolve.done | sessionId=${targetSessionId} | epoch=${resyncEpoch} | replayedFinal=${summary.replayedFinal} | replayedTools=${summary.replayedTools} | elapsedMs=${elapsedMs}`
                    );
                    await this.updateResyncStallState(targetSessionId, summary, reason);
                    const state = this.turnStateBySession.get(targetSessionId);
                    if (state && this.sessionIdleReceivedBySession.has(targetSessionId) && !this.getTurnAssistantMsgId(targetSessionId)) {
                        await this.checkCompactionOnlyStop(targetSessionId, state);
                    }
                })
                .catch((error) => {
                    this.logUiDebug(`EXT: resyncResolve.fail | sessionId=${targetSessionId} | epoch=${resyncEpoch} | err=${String(error)}`);
                })
                .finally(async () => {
                    this.resyncInFlightBySession.delete(targetSessionId);
                    this.resyncCooldownUntilBySession.set(targetSessionId, Date.now() + this.resyncCooldownMs);
                    if (this.turnFinalAtBySession.has(targetSessionId) && this.finalizingMsgIdBySession.has(targetSessionId)) {
                        this.logUiDebug(`EXT: resync.settle-handoff | sessionId=${targetSessionId} | reason=final-locked`);
                        await this.runResyncSettleCheck(targetSessionId, 'resync-final-locked');
                        return;
                    }
                    // Secondary FP detection: turnFinalAt set but finalizingMsgId is NOT set
                    if (this.turnFinalAtBySession.has(targetSessionId) && !this.finalizingMsgIdBySession.has(targetSessionId)) {
                        this.logUiDebug(`EXT: fp.detect | sessionId=${targetSessionId} | location=resync-finally | reason=${reason}`);
                        this.resetFalsePositiveFinal(targetSessionId, `resync:${reason}`);
                        return;
                    }
                    this.armNonFinalResyncLoop(targetSessionId, `post-resolve:${reason}`);
                });

            this.resyncInFlightBySession.set(targetSessionId, task);
            await task;
        }
    }

    private shouldReplayResyncMessage(sessionId: string, info: any): boolean {
        if (!sessionId || !info) return false;

        const result = this.shouldReplayResyncMessageInternal(sessionId, info);
        const rootSessionId = this.subagentToParentSessionMap.get(sessionId) || sessionId;
        if (this.subagentToParentSessionMap.has(sessionId)) {
            const marker = result ? 'resync.subagent.replay.accept' : 'resync.subagent.replay.skip';
            this.logUiDebug(`EXT: ${marker} | rootSessionId=${rootSessionId} | targetSessionId=${sessionId} | reason=filter-rules | source=resync`);
        }
        return result;
    }

    private shouldReplayResyncMessageInternal(sessionId: string, info: any): boolean {
        if (!sessionId || !info) return false;

        // Session-local subagent replay filter rules (Task 3)
        const isSubagent = this.subagentToParentSessionMap.has(sessionId);
        if (isSubagent) {
            // Exclude summary=true and mode=compaction for subagent replay
            if (info?.summary === true) return false;
            if (info?.mode === 'compaction') return false;

            // Session-local anchor checks (prioritized)
            const userMsgId = this.currentTurnUserMsgIdBySession.get(sessionId);
            const parentId = info?.parentID;
            const pendingUser = this.pendingUserMsgIdBySession.get(sessionId);

            // 1. Current-turn anchor match
            if (userMsgId && parentId === userMsgId) return true;

            // 2. Pending-user anchor match
            if (pendingUser && parentId === pendingUser) return true;

            // 3. Conservative time fallback when both anchors missing
            if (!userMsgId && !pendingUser) {
                const createdAt = info?.time?.created;
                const startedAt = this.currentTurnStartedAtBySession.get(sessionId);
                if (typeof startedAt === 'number' && typeof createdAt === 'number') {
                    if (createdAt >= startedAt - 2000 && info?.role === 'assistant') {
                        return true;
                    }
                }
            }
            return false;
        }

        const userMsgId = this.nativeBackend ? this.foregroundPromptRoot(sessionId)
            : this.currentTurnUserMsgIdBySession.get(sessionId);
        const parentId = info?.parentID;
        if (userMsgId && parentId === userMsgId) return true;
        // Explicit ancestry outranks temporal proximity. A previous background
        // reply can finish milliseconds before the next prompt is admitted.
        if (userMsgId && typeof parentId === 'string' && parentId) return false;
        if (this.nativeBackend) return false;
        if (this.isCompactionSummaryInfo(info)) return false;
        const createdAt = info?.time?.created;
        const startedAt = this.currentTurnStartedAtBySession.get(sessionId);
        if (typeof startedAt === 'number' && typeof createdAt === 'number') {
            if (createdAt >= startedAt - 2000 && info?.role === 'assistant') {
                return true;
            }
        }
        return false;
    }

    private getExportTextParts(message: any): Array<{ text: string }> {
        const parts = Array.isArray(message?.parts) ? message.parts : [];
        const textParts = parts.filter((part: any) => part?.type === 'text' && typeof part.text === 'string');
        if (textParts.length) return textParts;
        if (typeof message?.text === 'string' && message.text.length) {
            return [{ text: message.text }];
        }
        if (typeof message?.content?.text === 'string' && message.content.text.length) {
            return [{ text: message.content.text }];
        }
        return [];
    }

    private async resyncLimited(sessionId: string, resyncEpoch?: number): Promise<{ replayedFinal: number; replayedTools: number; newestObservedMsgId?: string }> {
        const result: { replayedFinal: number; replayedTools: number; newestObservedMsgId?: string } = { replayedFinal: 0, replayedTools: 0 };
        const recentLimit = 200;
        const anchorMsgId = this.lastObservedMsgIdBySession.get(sessionId);
        let list: any[] = [];
        let source: 'recent' | 'full' = 'recent';

        const recentMessages = await this.readMessages(sessionId, recentLimit);
        const recentList = Array.isArray(recentMessages) ? recentMessages : [];
        const hasAnchor = typeof anchorMsgId === 'string' && anchorMsgId.length > 0;
        const anchorHit = hasAnchor && recentList.some((item) => item?.info?.id === anchorMsgId);

        if (!hasAnchor || anchorHit) {
            list = recentList;
            source = 'recent';
        } else {
            const fullMessages = await this.readMessages(sessionId);
            list = Array.isArray(fullMessages) ? fullMessages : [];
            source = 'full';
        }
        const newestObserved = [...list].reverse().find((item) => typeof item?.info?.id === 'string' && item.info.id.startsWith('msg_'))?.info?.id;
        if (typeof newestObserved === 'string') {
            this.lastObservedMsgIdBySession.set(sessionId, newestObserved);
            result.newestObservedMsgId = newestObserved;
        }
        this.logUiDebug(`EXT: resync.fetch.path | sessionId=${sessionId} | source=${source} | anchor=${anchorMsgId || 'null'} | anchorHit=${String(anchorHit)} | recentCount=${recentList.length} | usedCount=${list.length}`);
        const rootIdForFetch = this.subagentToParentSessionMap.get(sessionId) || sessionId;
        this.logUiDebug(`EXT: resync.group.fetch | rootSessionId=${rootIdForFetch} | targetSessionId=${sessionId} | reason=resync-limited | source=${source}`);

        // Pre-scan: find the last stop-final message
        let lastStopFinalId: string | undefined;
        for (const m of list) {
            if (m?.info?.role === 'assistant' && m?.info?.finish === 'stop' && typeof m?.info?.id === 'string') {
                lastStopFinalId = m.info.id;
            }
        }

        for (const item of list) {
            if (typeof resyncEpoch === 'number' && !this.isResyncRunActive(sessionId, resyncEpoch)) {
                this.logUiDebug(`EXT: resync.drop.stale | sessionId=${sessionId} | epoch=${resyncEpoch} | stage=scan`);
                return result;
            }
            const info = item?.info || {};
            if (!this.shouldReplayResyncMessage(sessionId, info)) continue;
            const messageId = info?.id;
            const role = info?.role;
            if (role === 'assistant' && typeof messageId === 'string') {
                if (typeof info?.parentID === 'string' && info.parentID.length) {
                    const turnUser = this.currentTurnUserMsgIdBySession.get(sessionId);
                    if (turnUser && info.parentID === turnUser) {
                        this.setCurrentTurnAssistantMsgId(sessionId, messageId, 'resync-limited');
                    }
                }
            }

            const parts = Array.isArray(item?.parts) ? item.parts : [];
            if (parts.length) {
                for (const part of parts) {
                    if (typeof resyncEpoch === 'number' && !this.isResyncRunActive(sessionId, resyncEpoch)) {
                        this.logUiDebug(`EXT: resync.drop.stale | sessionId=${sessionId} | epoch=${resyncEpoch} | stage=parts`);
                        return result;
                    }
                    const normalizedPart = {
                        ...part,
                        sessionID: part?.sessionID || sessionId,
                        messageID: part?.messageID || messageId
                    };
                    const events = this.mapServerEventToChatEvents('message.part.updated', { part: normalizedPart }, 'resync');
                    if (events.length) {
                        const filtered = events;
                        if (filtered.some((event) => event.type === 'files')) {
                            result.replayedTools += 1;
                        }
                        if (filtered.length) {
                            this.emitChatEvents(filtered);
                        }
                    }
                }
            } else if (role === 'assistant' && typeof messageId === 'string') {
                const textParts = this.getExportTextParts(item);
                for (const part of textParts) {
                    if (typeof resyncEpoch === 'number' && !this.isResyncRunActive(sessionId, resyncEpoch)) {
                        this.logUiDebug(`EXT: resync.drop.stale | sessionId=${sessionId} | epoch=${resyncEpoch} | stage=textparts`);
                        return result;
                    }
                    const events = this.mapServerEventToChatEvents(
                        'message.part.updated',
                        { part: { type: 'text', text: part.text, sessionID: sessionId, messageID: messageId } },
                        'resync'
                    );
                    if (events.length) {
                        this.emitChatEvents(events);
                    }
                }
            }

            if (role === 'assistant' && typeof messageId === 'string') {
                const isSubagentLane = this.subagentToParentSessionMap.has(sessionId);
                const lane: EventLane = isSubagentLane ? 'subagent' : (sessionId === this.currentSessionId || this.turnStateBySession.has(sessionId) ? 'main' : 'unknown');
                const completedAt = info?.time?.completed;
                const isFinal = this.isCompletionFinal(info);
                let acceptedFinal = false;
                if (!isFinal || this.hasRunningToolsForMessage(messageId) || info?.finish === 'tool-calls') {
                    this.emitAssistantPhase(undefined, {
                        sessionId,
                        messageId,
                        parentId: typeof info?.parentID === 'string' ? info.parentID : undefined,
                        source: 'resync',
                        lane,
                        phase: 'assistant_progress',
                        reason: !isFinal ? 'non-final' : 'running-tools-or-tool-calls'
                    });
                }
                if (isFinal) {
                    this.emitAssistantPhase(undefined, {
                        sessionId,
                        messageId,
                        parentId: typeof info?.parentID === 'string' ? info.parentID : undefined,
                        source: 'resync',
                        lane,
                        phase: 'assistant_final_candidate',
                        reason: 'finish-stop'
                    });
                    if (!isSubagentLane) {
                        // Stale-override guard: if this is the last stop-final and parentId mismatches currentUser, override
                        if (messageId === lastStopFinalId && info.finish === 'stop') {
                            const currentUser = this.currentTurnUserMsgIdBySession.get(sessionId);
                            const parentId = info?.parentID;
                            if (currentUser !== undefined && typeof parentId === 'string' && parentId.length > 0 && currentUser !== parentId) {
                                this.logUiDebug(
                                    `turn.anchor.stale-override | sessionId=${sessionId} | oldUser=${currentUser} | newUser=${parentId} | triggerMsg=${messageId}`
                                );
                                this.setCurrentTurnUserMsgId(sessionId, parentId, 'resync-stale-override');
                            }
                        }
                        this.maybeBackfillTurnUserAnchor(sessionId, info);
                        if (this.shouldAcceptTurnCompletionFinal(sessionId, info)) {
                            this.logUiDebug(`EXT: turn.final.accept | sessionId=${sessionId} | msgId=${messageId} | finish=${String(info?.finish || '')} | source=resync`);
                            this.markTurnFinal(sessionId, messageId, 'resync');
                            acceptedFinal = true;
                        } else {
                            this.logUiDebug(`EXT: turn.final.skip | sessionId=${sessionId} | msgId=${messageId} | finish=${String(info?.finish || '')} | source=resync`);
                        }
                    } else if (this.shouldAcceptSubagentCompletionFinal(sessionId, info)) {
                        acceptedFinal = true;
                        this.logUiDebug(`EXT: subagent.final.accept | sessionId=${sessionId} | msgId=${messageId} | finish=${String(info?.finish || '')} | source=resync`);
                    } else {
                        this.logUiDebug(`EXT: subagent.final.skip | sessionId=${sessionId} | msgId=${messageId} | finish=${String(info?.finish || '')} | source=resync`);
                    }
                }
                const shouldEmit = isFinal && acceptedFinal && this.shouldEmitFinalMeta(sessionId, messageId, completedAt, info?.finish, 'resync');
                const phase = isSubagentLane ? 'subagent-final-accepted' : 'turn-final-accepted';
                if (shouldEmit && this.consumePhaseOnce(sessionId, messageId, phase)) {
                    this.emitAssistantPhase(undefined, {
                        sessionId,
                        messageId,
                        parentId: typeof info?.parentID === 'string' ? info.parentID : undefined,
                        source: 'resync',
                        lane,
                        phase: 'assistant_final_accepted',
                        reason: isSubagentLane ? 'subagent-final-accepted' : 'turn-final-accepted'
                    });
                    const messageIndex = this.registerMessage(messageId, sessionId);
                    this.recordAssistantMsgId(sessionId, messageId);
                    this.emitChatEvents([
                        {
                            type: 'assistantMessageMeta',
                            sessionId,
                            assistantMsgId: messageId,
                            messageId,
                            messageIndex,
                            tmpKey: this.getPendingAssistantTmpKey(sessionId)
                        }
                    ]);
                    result.replayedFinal += 1;
                }
            }
        }
        return result;
    }

    public async checkVersion(): Promise<string> {
        try {
            await this.ensureServer();
            if (this.protocolBinding) return this.protocolBinding.identity.version;
            const health = await this.requestJson<{ healthy: boolean; version?: string }>('GET', '/global/health');
            return typeof health?.version === 'string' ? health.version : 'unknown';
        } catch {
            return this.execute(['--version']);
        }
    }

    public async chat(
        message: string,
        options: { model?: string; variant?: string; sessionId: string; continueSession?: boolean; files?: ChatFilePart[]; mode?: string; nativeGoal?: GoalAction; signal?: AbortSignal },
        onEvent?: (event: ChatEvent) => void
    ): Promise<void> {
        const sessionId = options.sessionId.trim();
        const admittedTurn=this.turnStateBySession.get(sessionId);
        await this.ensureServer();
        if (!sessionId) {
            throw new Error('Missing session ID for chat request.');
        }
        const listener = onEvent ? (event: ChatEvent) => onEvent(event) : undefined;
        if (options.signal?.aborted) throw new Error('Chat request cancelled.');

        if (this.manualCompactions?.has(sessionId)) throw new Error('Compaction is still running. Wait for it to finish before sending.');
        if (options.nativeGoal && !['set', 'resume'].includes(options.nativeGoal.kind)) throw new Error('Goal controls do not start a chat turn.');
        if (options.nativeGoal && !this.nativeBackend) throw new Error('Goal is unavailable in this OpenCode service.');
        if (!this.nativeBackend) await this.repairFailedCompaction(sessionId);
        const payload: any = {
            parts: [{ type: 'text', text: message }]
        };
        const modelRef = this.parseModelRef(options.model);
        if (modelRef) {
            payload.model = modelRef;
        }
        payload.agent = options.mode || 'plan';
        this.expectedMainAgentBySession.set(sessionId, options.mode || 'plan');
        if (options.files && options.files.length) {
            payload.parts.push(...options.files.map((file) => {
                if (typeof file === 'string') {
                    return { type: 'file', path: file };
                }
                return {
                    type: 'file',
                    mime: file.mime,
                    url: file.url
                };
            }));
        }

        const turn = this.nativeBackend?admittedTurn:this.turnStateBySession.get(sessionId);
        if (listener) this.eventListeners.add(listener);
        let cancelWait: (() => void) | undefined;
        try {
            if (this.nativeBackend) {
                const binding=this.protocolBinding!,waitingAt=Date.now();
                this.logUiDebug(`EXT: native.admission.wait | sessionId=${sessionId}`);
                await this.getWorkspaceMutationGate().admit(async()=>{
                    const assertCurrent=()=>{
                        if(binding!==this.protocolBinding||!binding.isCurrent()||this.turnStateBySession.get(sessionId)!==turn||
                            this.canceledActiveTurnBySession.get(sessionId)===true||options.signal?.aborted)throw Error('Chat request superseded or cancelled.');
                    };
                    assertCurrent();
                    this.logUiDebug(`EXT: native.admission.start | sessionId=${sessionId} | waitedMs=${Date.now()-waitingAt}`);
                    const native = binding.native!, id = `msg_${Date.now().toString(36)}_${crypto.randomBytes(10).toString('hex')}`;
                    if (modelRef) await native.controls.selectModel(sessionId, { providerID: modelRef.providerID, id: modelRef.modelID, ...(options.variant ? { variant: options.variant } : {}) });
                    await native.controls.selectAgent(sessionId, options.mode || 'plan');
                    assertCurrent();
                    if (options.nativeGoal) {
                        await new V2GoalAdapter(native.transport).command(sessionId, options.nativeGoal);
                    } else {
                    this.setCurrentTurnUserMsgId(sessionId, id, 'native-admission-owner');
                    this.promptWatchdog.watch({sessionId,rootId:id});
                    await native.sessions.admit(sessionId, { id, ...internalTaskPrompt(message,sessionId,id), delivery: this.backgroundRouter.isBackgroundExecution(sessionId) ? 'queue' : 'steer', files: options.files?.map(file =>
                        ({ uri: typeof file === 'string' ? vscode.Uri.file(file).toString() : file.url })) });
                    this.handleClassifiedServerEvent('message.updated', { info: { id, sessionID: sessionId, role: 'user', time: { created: Date.now() } } }, 'sse', 0);
                    }
                    this.logUiDebug(`EXT: native.admission.submitted | sessionId=${sessionId} | elapsedMs=${Date.now()-waitingAt}`);
                });
            } else {
                if (options.signal?.aborted) throw new Error('Chat request cancelled.');
                await this.requestJson('POST', `/session/${sessionId}/prompt_async`, payload);
            }
            const completed = this.waitForTurnCompletionFinal(sessionId);
            if (!options.signal) await completed;
            else await new Promise((resolve, reject) => {
                cancelWait = () => reject(new Error('Chat request cancelled.'));
                options.signal!.addEventListener('abort', cancelWait, { once: true });
                if (options.signal!.aborted) cancelWait();
                void completed.then(resolve, reject);
            });
            if (turn?.terminalError) throw new Error(turn.terminalError);
            if (listener && !this.getTurnAssistantMsgId(sessionId)) {
                await new Promise((resolve) => setTimeout(resolve, 1000));
            }
        } finally {
            if (cancelWait) options.signal?.removeEventListener('abort', cancelWait);
            if (listener) this.eventListeners.delete(listener);
        }
    }

    public async appendPrompt(
        sessionId: string,
        message: string,
        options: { model?: string; mode?: string; clientMessageId?: string; rootUserMsgId?: string } = {}
    ): Promise<void | { inboxId: string; generation: number }> {
        await this.ensureServer();
        if (!sessionId) {
            throw new Error('Missing session ID for append request.');
        }
        if (this.nativeBackend) {
            const captured=this.protocolBinding!;
            return this.getWorkspaceMutationGate().admit(async()=>{
                if(captured!==this.protocolBinding||!captured.isCurrent())throw Error('Append service binding changed.');
                if (!this.canAppendToCurrentTurn(sessionId, options.rootUserMsgId)) throw new Error('This turn can no longer be appended to.');
                const binding = this.protocolBinding!, id = `msg_${Date.now().toString(36)}_${crypto.randomBytes(10).toString('hex')}`;
                const pending = this.appendTurnStateBySession.get(sessionId)?.pending.find(item => item.clientMessageId === options.clientMessageId && !item.serverMsgId);
                if (!pending) throw new Error('This append request is no longer pending.');
                // Bind durable identity before admission so a fast delivered event cannot bind another item.
                pending.serverMsgId = id;
                this.appendTurnStateBySession.get(sessionId)!.appendUserMsgIds.add(id);
                const root=options.rootUserMsgId||this.getAppendRootUserMsgId(sessionId)||id;
                const roots=this.nativeAppendRootsBySession.get(sessionId)||new Map<string,string>();
                roots.set(id,root);this.nativeAppendRootsBySession.set(sessionId,roots);
                try{await captured.native!.sessions.admit(sessionId, { id, ...internalTaskPrompt(message,sessionId,root), delivery: 'queue' });}
                catch(error){if(!(error instanceof BackendOperationError&&error.reason==='ambiguous'))roots.delete(id);throw error;}
                return { inboxId: id, generation: binding.generation };
            });
        }
        const rootUserMsgId = typeof options.rootUserMsgId === 'string' && options.rootUserMsgId
            ? options.rootUserMsgId
            : undefined;
        if (!this.canAppendToCurrentTurn(sessionId, rootUserMsgId)) {
            throw new Error('This turn can no longer be appended to.');
        }
        const clientMessageId = typeof options.clientMessageId === 'string' ? options.clientMessageId : '';
        if (clientMessageId) {
            const appendState = this.appendTurnStateBySession.get(sessionId);
            const pending = appendState?.pending.some((item) => item.clientMessageId === clientMessageId && !item.serverMsgId);
            if (!pending) {
                throw new Error('This append request is no longer pending.');
            }
        }
        if (this.manualCompactions?.has(sessionId)) throw new Error('Compaction is still running. Wait for it to finish before sending.');
        await this.repairFailedCompaction(sessionId);
        if (!this.canAppendToCurrentTurn(sessionId, rootUserMsgId)
            || (clientMessageId && !this.appendTurnStateBySession.get(sessionId)?.pending.some(item => item.clientMessageId === clientMessageId && !item.serverMsgId))) {
            throw new Error('This append request is no longer pending.');
        }
        const payload: any = {
            parts: [{ type: 'text', text: message }]
        };
        const modelRef = this.parseModelRef(options.model);
        if (modelRef) {
            payload.model = modelRef;
        }
        if (typeof options.mode === 'string' && options.mode) {
            payload.agent = options.mode;
            this.expectedMainAgentBySession.set(sessionId, options.mode);
        }
        await this.requestJson('POST', `/session/${sessionId}/prompt_async`, payload);
    }

    private toBodyPreview(value: unknown, maxLen = 500): string {
        let text = '';
        if (typeof value === 'string') {
            text = value;
        } else {
            try {
                text = JSON.stringify(value);
            } catch {
                text = String(value);
            }
        }
        if (!text) return '';
        return text.length > maxLen ? `${text.slice(0, maxLen)}...` : text;
    }

    private getBaseUrlForLog(): string {
        const base = this.serverController.getBaseUrl();
        return base.replace(/\/$/, '');
    }

    private getQuestionDirectory(sessionId: string): string {
        return this.lastCwdBySession.get(sessionId) || this.workspaceRoot;
    }

    private getPermissionDirectory(sessionId: string): string {
        return this.lastCwdBySession.get(sessionId) || this.workspaceRoot;
    }

    private buildQuestionListPath(sessionId: string): string {
        const directory = this.getQuestionDirectory(sessionId);
        return `/question?directory=${encodeURIComponent(directory)}`;
    }

    private buildQuestionReplyPath(sessionId: string, requestId: string): string {
        const directory = this.getQuestionDirectory(sessionId);
        return `/question/${encodeURIComponent(requestId)}/reply?directory=${encodeURIComponent(directory)}`;
    }

    private async listQuestions(sessionId: string): Promise<QuestionListItem[]> {
        const reqPath = this.buildQuestionListPath(sessionId);
        const response = await this.serverFetch(reqPath, { method: 'GET' }, {
            opName: 'question.list',
            timeoutMs: 5000,
            retry: false
        });
        const contentType = response.headers.get('content-type') || '';
        const rawText = await response.text();
        const bodyPreview = this.toBodyPreview(rawText, 300);
        this.logUiDebug(`EXT: question.list | status=${response.status} | contentType=${contentType || 'unknown'} | bodyPreview=${bodyPreview || 'empty'}`);
        if (response.status >= 400) {
            return [];
        }
        if (!contentType.toLowerCase().includes('application/json')) {
            return [];
        }
        try {
            const parsed = rawText ? JSON.parse(rawText) : [];
            return Array.isArray(parsed) ? parsed as QuestionListItem[] : [];
        } catch {
            return [];
        }
    }

    private extractSelection(result: any): { selectedId?: string; selectedLabel?: string } {
        if (!result || typeof result !== 'object') return {};
        const selectedId = typeof result.selectedId === 'string' && result.selectedId.trim().length
            ? result.selectedId.trim()
            : undefined;
        const selectedLabel = typeof result.selectedLabel === 'string' && result.selectedLabel.trim().length
            ? result.selectedLabel.trim()
            : undefined;
        return { selectedId, selectedLabel };
    }

    private extractMatrixAnswers(result: any): string[][] {
        if (!result || typeof result !== 'object' || !Array.isArray(result.answers)) return [];
        const matrix: string[][] = [];
        for (const row of result.answers) {
            if (!Array.isArray(row)) return [];
            const normalized = row
                .filter((value) => typeof value === 'string')
                .map((value) => value.trim())
                .filter((value) => value.length > 0);
            if (!normalized.length) return [];
            matrix.push(normalized);
        }
        return matrix;
    }

    private async resolveQuestionRequestId(sessionId: string, callId: string, requestId?: string): Promise<string | undefined> {
        const questions = await this.listQuestions(sessionId);
        let match: QuestionListItem | undefined;
        if (requestId) {
            match = questions.find((item) => item?.id === requestId);
        }
        if (!match) {
            match = questions.find((item) => item?.sessionID === sessionId && item?.tool?.callID === callId);
        }
        this.logUiDebug(`EXT: question.match | callId=${callId} | requestId=${requestId || 'none'} | matched=${String(Boolean(match))} | count=${questions.length}`);
        return match?.id;
    }

    private buildQuestionAnswers(selection: { selectedId?: string; selectedLabel?: string }, pending?: PendingQuestionControl, directAnswers?: string[][]): string[][] {
        if (Array.isArray(directAnswers) && directAnswers.length) {
            return directAnswers;
        }
        const direct = selection.selectedLabel || selection.selectedId || '';
        if (!direct) return [];
        if (!pending?.options?.length) return [[direct]];
        const found = pending.options.find((option) => option.id === selection.selectedId || option.label === selection.selectedLabel);
        return [[found?.label || direct]];
    }

    private async postQuestionReply(sessionId: string, requestId: string, answers: string[][]): Promise<void> {
        const reqPath = this.buildQuestionReplyPath(sessionId, requestId);
        const url = `${this.getBaseUrlForLog()}${reqPath.startsWith('/') ? reqPath : `/${reqPath}`}`;
        const response = await this.serverFetch(
            reqPath,
            { method: 'POST', body: JSON.stringify({ answers }), headers: { 'Content-Type': 'application/json' } },
            { opName: 'question.reply', timeoutMs: 5000, retry: false }
        );
        const contentType = response.headers.get('content-type') || '';
        this.logUiDebug(`EXT: toolResult.post | url | ${url} | status | ${response.status} | contentType | ${contentType || 'unknown'}`);

        if (response.status >= 400 || contentType.toLowerCase().includes('text/html')) {
            const text = await response.text();
            const preview = this.toBodyPreview(text, 200);
            this.logUiDebug(`EXT: toolResult.post.body | preview=${preview || 'empty'}`);
            throw new Error(`Question reply rejected: status=${response.status} contentType=${contentType || 'unknown'}`);
        }

        if (contentType.toLowerCase().includes('application/json')) {
            const text = await response.text();
            if (!text.trim()) return;
            try {
                const parsed = JSON.parse(text);
                if (parsed === false) {
                    throw new Error('Question reply returned false');
                }
            } catch (error) {
                throw new Error(`Question reply parse failed: ${String(error)}`);
            }
        }
    }

    public async sendToolResult(payload: {
        sessionId: string;
        callId: string;
        requestId?: string;
        result: unknown;
    }): Promise<void> {
        await this.ensureServer();
        const sessionId = payload.sessionId.trim();
        if (!sessionId) {
            throw new Error('Missing session ID for tool result.');
        }

        const pending = this.getPendingQuestion(sessionId, payload.callId);
        const matrixAnswers = this.extractMatrixAnswers(payload.result);
        const selection = this.extractSelection(payload.result);
        if (!matrixAnswers.length && !selection.selectedId && !selection.selectedLabel) {
            throw new Error('Missing selected option payload');
        }

        const resolvedRequestId = await this.resolveQuestionRequestId(sessionId, payload.callId, payload.requestId);
        if (!resolvedRequestId) {
            throw new Error('No matching question request found for callId');
        }
        const answers = this.buildQuestionAnswers(selection, pending, matrixAnswers);
        if (!answers.length) {
            throw new Error('Invalid question answer payload');
        }
        await this.postQuestionReply(sessionId, resolvedRequestId, answers);
        this.clearPendingQuestion(sessionId, payload.callId);
    }

    private reviewedQuestionsByScope = new Map<string, { sessionId: string; callId: string }[]>();
    public async refreshQuestionRequests(scopeSessionId: string) {
        const workspace = this.workspaceRoot;
        const snapshot = await this.questionReview.snapshot(scopeSessionId);
        if (workspace !== this.workspaceRoot) throw new Error('Question workspace changed');
        const pending = snapshot.requests.filter(r => r.state === 'pending' && r.callId && (r.questions?.length || r.nativeForm));
        for (const old of this.reviewedQuestionsByScope.get(scopeSessionId) || []) {
            if (!pending.some(r => r.sessionId === old.sessionId && r.callId === old.callId)) this.clearPendingQuestion(old.sessionId, old.callId);
        }
        for (const card of pending) {
            const question = card.questions?.[0];
            this.rememberPendingQuestion(card.sessionId, { callId: card.callId!, requestId: card.requestId,
                title: question?.title || card.nativeForm?.title || 'Question', prompt: question?.prompt || card.nativeForm?.title || '',
                options: question?.options || [], questions: card.questions || [] });
        }
        this.reviewedQuestionsByScope.set(scopeSessionId, pending.map(r => ({ sessionId: r.sessionId, callId: r.callId! })));
        return snapshot;
    }
    public async respondReviewedQuestion(input: Parameters<PermissionReviewService['respond']>[0]) {
        await this.questionReview.respond(input);
    }

    public async refreshPermissionRequests(scopeSessionId: string): Promise<PermissionSnapshot> {
        const workspace = this.workspaceRoot;
        const snapshot = await this.permissionReview.snapshot(scopeSessionId);
        if (workspace !== this.workspaceRoot) throw new Error('Permission workspace changed during observation');
        const owners = new Set(snapshot.requests.map(r => r.sessionId));
        const sessions = new Set([scopeSessionId, ...owners, ...(this.permissionOwnersByScope.get(scopeSessionId) ?? [])]);
        for (const session of sessions) {
            const pending = new Set(snapshot.requests.filter(r => r.sessionId === session && r.state === 'pending').map(r => r.requestId));
            for (const id of this.pendingPermissionIdsBySession.get(session) ?? []) if (!pending.has(id)) this.clearPendingPermission(session, id);
            for (const id of pending) this.rememberPendingPermission(session, id);
        }
        this.permissionOwnersByScope.set(scopeSessionId, owners);
        return snapshot;
    }

    public async respondPermission(payload: {
        sessionId: string; permissionId?: string; requestId?: string;
        scopeSessionId?: string; reviewToken?: string; response: PermissionReply;
    }): Promise<void> {
        const requestId = payload.requestId || payload.permissionId || '';
        if (!requestId || (payload.requestId && payload.permissionId && payload.requestId !== payload.permissionId))
            throw new Error('Exact original permission request ID required');
        await this.permissionReview.respond({ scopeSessionId: payload.scopeSessionId || payload.sessionId,
            sessionId: payload.sessionId, requestId, reviewToken: payload.reviewToken || '', response: payload.response });
        this.clearPendingPermission(payload.sessionId, requestId);
    }

    public async getTuiControlResponseSchemaSummary(): Promise<string> {
        await this.ensureServer();
        const response = await this.serverFetch('/doc', { method: 'GET' }, { opName: 'doc.fetch', timeoutMs: 5000 });
        const text = await response.text();
        if (!response.ok) {
            throw new Error(`Failed to fetch /doc: ${response.status}`);
        }
        let parsed: any;
        try {
            parsed = JSON.parse(text);
        } catch (error) {
            throw new Error(`Invalid /doc JSON: ${String(error)}`);
        }

        const paths = parsed?.paths || {};
        const postResp = paths?.['/tui/control/response']?.post;
        const getNext = paths?.['/tui/control/next']?.get;
        const getQuestion = paths?.['/question']?.get;
        const postQuestionReply = paths?.['/question/{requestID}/reply']?.post;
        const responseSchema = postResp?.requestBody?.content?.['application/json']?.schema || {};
        const nextSchema = getNext?.responses?.['200']?.content?.['application/json']?.schema || {};
        const questionListSchema = getQuestion?.responses?.['200']?.content?.['application/json']?.schema || {};
        const questionReplySchema = postQuestionReply?.requestBody?.content?.['application/json']?.schema || {};

        const lines = [
            `operationId(/tui/control/response): ${postResp?.operationId || 'missing'}`,
            `requestSchema(/tui/control/response): ${JSON.stringify(responseSchema)}`,
            `operationId(/tui/control/next): ${getNext?.operationId || 'missing'}`,
            `responseSchema(/tui/control/next): ${JSON.stringify(nextSchema)}`,
            `operationId(/question): ${getQuestion?.operationId || 'missing'}`,
            `responseSchema(/question): ${JSON.stringify(questionListSchema)}`,
            `operationId(/question/{requestID}/reply): ${postQuestionReply?.operationId || 'missing'}`,
            `requestSchema(/question/{requestID}/reply): ${JSON.stringify(questionReplySchema)}`
        ];
        return lines.join('\n');
    }

    public async listModels(): Promise<ModelInfo[]> {
        await this.ensureServer();
        if (this.nativeBackend) return (await this.nativeBackend.controls.models()).filter(model => model.enabled).map(model => ({
            id: model.ref.id, providerId: model.ref.providerID, fullId: `${model.ref.providerID}/${model.ref.id}`,
            name: model.name, variants: [...model.variants], contextLimit: model.contextLimit,
        }));
        let attempts = 0;
        let models: ModelInfo[] = [];
        while (attempts < 2) {
            const payload = await this.requestJson<any>('GET', '/config/providers');
            const providers = Array.isArray(payload?.providers) ? payload.providers : [];
            models = [];
            for (const provider of providers) {
                const providerId = typeof provider?.id === 'string' ? provider.id : '';
                const modelMap = provider?.models || {};
                for (const modelId of Object.keys(modelMap)) {
                    const model = modelMap[modelId] || {};
                    const id = typeof model?.id === 'string' ? model.id : modelId;
                    const name = typeof model?.name === 'string' ? model.name : `${providerId}/${id}`;
                    const variants = model?.variants ? Object.keys(model.variants) : [];
                    const fullId = providerId ? `${providerId}/${id}` : id;
                    const contextLimitRaw = model?.limit?.context;
                    const contextLimit = Number.isFinite(Number(contextLimitRaw)) ? Number(contextLimitRaw) : undefined;
                    models.push({ id, providerId, name, fullId, variants, contextLimit });
                }
            }
            if (models.length) {
                break;
            }
            attempts += 1;
            await new Promise((resolve) => setTimeout(resolve, 300));
        }
        await this.applyCopilotSpeedMultipliers(models);
        return models;
    }

    public async listAgents(): Promise<AgentInfo[]> {
        await this.ensureServer();
        if (this.nativeBackend) return (await this.nativeBackend.controls.agents()).map(agent => ({
            id: agent.id, mode: agent.mode, hidden: agent.hidden, description: typeof agent.native.description === 'string' ? agent.native.description : undefined,
        }));
        const payload = await this.requestJson<any[]>('GET', '/agent');
        const list = Array.isArray(payload) ? payload : [];
        const agents: AgentInfo[] = [];
        for (const item of list) {
            const id = typeof item?.name === 'string' ? item.name : '';
            if (!id) continue;
            const mode = typeof item?.mode === 'string' ? item.mode : '';
            const hidden = item?.hidden === true;
            const description = typeof item?.description === 'string' ? item.description : undefined;
            agents.push({ id, mode, hidden, description });
        }
        return agents;
    }

    public async listSessions(): Promise<SessionInfo[]> {
        await this.ensureServer();
        if (this.nativeBackend) {
            const sessions: SessionInfo[] = [], cursors = new Set<string>(); let cursor: string | undefined;
            for (let page = 0; page < 128; page++) {
                const result = await this.nativeBackend.sessions.listSessions({ cursor, limit: 200 });
                sessions.push(...result.items.filter(session => !session.parentId).map(session => ({ id: session.id, title: session.title || 'Untitled Session',
                    updated: new Date(session.updatedAt).toLocaleString(), cwd: typeof session.location.directory === 'string' ? session.location.directory : undefined })));
                if (!result.next) return sessions;
                if (cursors.has(result.next)) break;
                cursors.add(result.next); cursor = result.next;
            }
            throw new Error('OpenCode session pagination exceeded its bound.');
        }
        // Filter root sessions before OpenCode applies its result limit. Fetching the
        // unfiltered endpoint first lets busy subagent sessions consume the entire
        // window and makes older user-visible sessions disappear from history.
        const directory = encodeURIComponent(this.workspaceRoot || '.');
        const sessions = await this.requestJson<any[]>(
            'GET',
            `/session?directory=${directory}&roots=true&limit=1000`
        );
        if (!Array.isArray(sessions)) {
            return [];
        }
        const mapped = sessions.map((session) => ({
            id: session.id,
            title: session.title || 'Untitled Session',
            updated: session?.time?.updated ? new Date(session.time.updated).toLocaleString() : '',
            cwd: typeof session?.path?.cwd === 'string'
                ? session.path.cwd
                : (typeof session?.cwd === 'string' ? session.cwd : undefined),
            parentID: typeof session?.parentID === 'string' && session.parentID
                ? session.parentID
                : undefined,
            updatedMs: typeof session?.time?.updated === 'number' ? session.time.updated : 0
        }));
        mapped.sort((a, b) => b.updatedMs - a.updatedMs);
        return mapped.map(({ updatedMs, ...rest }) => rest);
    }

    public async createSession(): Promise<{ id: string }> {
        await this.ensureServer();
        if (this.nativeBackend) return { id: (await this.nativeBackend.sessions.createSession()).id };
        const session = await this.requestJson<any>('POST', '/session', {});
        if (session?.id) {
            return { id: session.id };
        }
        throw new Error('Failed to create session.');
    }

    public async forkSession(sessionId: string): Promise<{ id: string }> {
        if (!sessionId) throw new Error('Session ID is required to create a branch.');
        await this.ensureServer();
        if (this.nativeBackend) return { id: (await this.nativeBackend.controls.fork(sessionId)).id };
        const directory = encodeURIComponent(this.workspaceRoot || '.');
        const encodedSessionId = encodeURIComponent(sessionId);
        const session = await this.requestJson<any>(
            'POST',
            `/session/${encodedSessionId}/fork?directory=${directory}`,
            {}
        );
        if (session?.id) {
            return { id: session.id };
        }
        throw new Error('Failed to fork session.');
    }

    public async renameSession(sessionId: string, title: string): Promise<{ id: string; title: string }> {
        if (!sessionId) throw new Error('Session ID is required to rename a session.');
        const normalizedTitle = title.trim();
        if (!normalizedTitle) throw new Error('Session title cannot be empty.');
        await this.ensureServer();
        const directory = encodeURIComponent(this.workspaceRoot || '.');
        const encodedSessionId = encodeURIComponent(sessionId);
        if (this.nativeBackend) {
            await this.nativeBackend.controls.rename(sessionId, normalizedTitle);
            return { id: sessionId, title: normalizedTitle };
        }
        const session = await this.requestJson<any>(
            'PATCH',
            `/session/${encodedSessionId}?directory=${directory}`,
            { title: normalizedTitle }
        );
        if (!session?.id) throw new Error('Failed to rename session.');
        return {
            id: session.id,
            title: typeof session.title === 'string' && session.title.trim()
                ? session.title.trim()
                : normalizedTitle,
        };
    }

    public hasActiveTurn(sessionId: string): boolean {
        return Boolean(sessionId && this.turnStateBySession.has(sessionId));
    }

    public async getSessionInfo(sessionId: string): Promise<any> {
        await this.ensureServer();
        if (this.nativeBackend) return this.nativeBackend.sessionInfo(sessionId);
        return this.requestJson<any>('GET', `/session/${sessionId}`);
    }

    public async getSessionChildren(sessionId: string): Promise<any[]> {
        await this.ensureServer();
        if (this.nativeBackend) {
            const response = await this.nativeBackend.transport.request('GET', `/api/session?parentID=${encodeURIComponent(sessionId)}&limit=200`);
            const rows = (response as { data?: unknown }).data;
            if (!Array.isArray(rows)) throw new Error('Invalid OpenCode child session response');
            return rows;
        }
        const directory = encodeURIComponent(this.workspaceRoot || '.');
        const reqPath = `/session/${encodeURIComponent(sessionId)}/children?directory=${directory}`;
        const children = await this.requestJson<any[]>('GET', reqPath);
        return Array.isArray(children) ? children : [];
    }

    public async deleteSession(sessionId: string): Promise<boolean> {
        await this.ensureServer();
        if (this.nativeBackend) { await this.nativeBackend.controls.remove(sessionId); return true; }
        const directory = encodeURIComponent(this.workspaceRoot || '.');
        const reqPath = `/session/${encodeURIComponent(sessionId)}?directory=${directory}`;
        const result = await this.requestJson<any>('DELETE', reqPath);
        return Boolean(result);
    }

    public async exportSession(sessionId: string): Promise<any> {
        await this.ensureServer();
        if (this.nativeBackend) return { session: await this.nativeBackend.sessionInfo(sessionId), messages: await this.nativeBackend.history(sessionId) };
        const messages = await this.requestJson<any[]>( 'GET', `/session/${sessionId}/message`);
        const info = await this.requestJson<any>('GET', `/session/${sessionId}`);
        await this.prepareSupervisorHistory(sessionId, messages);
        return { session: info, messages };
    }

    public async exportSessionRecent(sessionId: string, limit = 200): Promise<any> {
        await this.ensureServer();
        if (this.nativeBackend) return { session: await this.nativeBackend.sessionInfo(sessionId), messages: await this.nativeBackend.history(sessionId, limit) };
        const safeLimit = Math.max(1, Math.floor(Number.isFinite(limit) ? limit : 200));
        const messages = await this.requestJson<any[]>('GET', `/session/${sessionId}/message?limit=${safeLimit}`);
        const info = await this.requestJson<any>('GET', `/session/${sessionId}`);
        await this.prepareSupervisorHistory(sessionId, messages);
        return { session: info, messages };
    }

    public async getSessionStatusType(sessionId: string): Promise<string | undefined> {
        if (!sessionId) return undefined;
        await this.ensureServer();
        if (this.nativeBackend) return (await this.nativeBackend.controls.active())[sessionId] ? 'busy' : 'idle';
        const statusMap = await this.requestJson<Record<string, { type?: unknown }>>('GET', '/session/status');
        const type = statusMap?.[sessionId]?.type;
        return typeof type === 'string' ? type : undefined;
    }

    public recoverActiveTurn(
        sessionId: string,
        userMessageId: string,
        assistantMessageId: string,
        startedAt?: number,
        executionId?: string,
    ): void {
        if (!sessionId || !userMessageId.startsWith('msg_') || !assistantMessageId.startsWith('msg_')) return;
        this.sessionIdleReceivedBySession.delete(sessionId);
        this.turnFinishedBySession.delete(sessionId);
        this.turnFinalMsgIdBySession.delete(sessionId);
        this.finalizingMsgIdBySession.delete(sessionId);
        this.currentTurnUserMsgIdBySession.set(sessionId, userMessageId);
        this.pendingUserMsgIdBySession.set(sessionId, userMessageId);
        this.currentTurnAssistantMsgIdBySession.set(sessionId, assistantMessageId);
        this.pendingAssistantMsgIdBySession.set(sessionId, assistantMessageId);
        const existingState = this.turnStateBySession.get(sessionId);
        const turnMessageIds = new Set(existingState?.turnMessageIds || []);
        turnMessageIds.add(userMessageId);
        turnMessageIds.add(assistantMessageId);
        const assistantMessageIds = new Set(existingState?.assistantMessageIds || []);
        assistantMessageIds.add(assistantMessageId);
        this.turnStateBySession.set(sessionId, {
            ...existingState,
            pendingUserLocalKey: executionId || existingState?.pendingUserLocalKey || userMessageId,
            assistantMsgId: assistantMessageId,
            exportInFlight: existingState?.exportInFlight ?? false,
            exportResolved: existingState?.exportResolved ?? false,
            resolvedUserMsgId: existingState?.resolvedUserMsgId || userMessageId,
            lastResolvedAssistantMsgId: assistantMessageId,
            turnMessageIds,
            assistantMessageIds,
        });
        const normalizedStartedAt = typeof startedAt === 'number' && Number.isFinite(startedAt) && startedAt > 0
            ? startedAt
            : Date.now();
        this.currentTurnStartedAtBySession.set(sessionId, normalizedStartedAt);
        this.scheduleSilenceResync(sessionId);
        this.logUiDebug(
            `EXT: turn.recover.active | sessionId=${sessionId} | userMsgId=${userMessageId} | ` +
            `assistantMsgId=${assistantMessageId} | startedAt=${normalizedStartedAt}`
        );
    }

    public async listSessionMessages(sessionId: string): Promise<any[]> {
        await this.ensureServer();
        if (this.nativeBackend) return this.nativeBackend.history(sessionId);
        const messages = await this.requestJson<any[]>('GET', `/session/${sessionId}/message`);
        return Array.isArray(messages) ? messages : [];
    }

    private manualCompactions = new Map<string, Promise<boolean>>();

    private async repairFailedCompaction(sessionId: string): Promise<void> {
        const workspace = this.workspaceRoot;
        const turn = this.turnStateBySession.get(sessionId);
        const repaired = await repairFailedManualCompaction(sessionId, async (method, path, body) => {
            if (workspace !== this.workspaceRoot || turn !== this.turnStateBySession.get(sessionId)) throw new Error('Session changed during compaction cleanup. Retry.');
            return this.requestJson(method, path, body);
        });
        if (workspace !== this.workspaceRoot || turn !== this.turnStateBySession.get(sessionId)) throw new Error('Session changed during compaction cleanup. Retry.');
        if (repaired) this.logUiDebug(`EXT: compaction.failed-control.removed | sessionId=${sessionId}`);
    }

    public async summarizeSession(
        sessionId: string,
        options: { providerID: string; modelID: string; auto?: boolean; allowFreeFallback?: boolean }
    ): Promise<boolean> {
        this.manualCompactions ??= new Map();
        if (this.manualCompactions.has(sessionId)) throw new Error('Compaction is already running for this session.');
        const operation = (async () => {
            const workspace = this.workspaceRoot;
            const turn = this.turnStateBySession.get(sessionId);
            const checkOwner = () => {
                if (workspace !== this.workspaceRoot || turn !== this.turnStateBySession.get(sessionId)) throw new Error('Session changed during compaction. Retry.');
            };
            await this.ensureServer();
            checkOwner();
            if (this.nativeBackend) {
                if (options.providerID || options.modelID) throw new Error('This backend selects compaction models through its compaction agent; per-request model overrides are unavailable.');
                await this.nativeCompaction.run(sessionId); checkOwner(); return true;
            }
            await this.repairFailedCompaction(sessionId);
            let selected = options;
            const attempted = new Set<string>();
            for (let attempt = 0; attempt < 3; attempt++) {
                checkOwner();
                attempted.add(`${selected.providerID}/${selected.modelID}`);
                const before = await this.requestJson<unknown>('GET', `/session/${sessionId}/message?limit=20`);
                checkOwner();
                try {
                    const result = await this.requestJson<unknown>('POST', `/session/${sessionId}/summarize`, {
                        providerID: selected.providerID, modelID: selected.modelID, auto: options.auto === true,
                    });
                    checkOwner();
                    const after = await this.requestJson<unknown>('GET', `/session/${sessionId}/message?limit=20`);
                    checkOwner();
                    verifyCompactionResult(before, after);
                    return Boolean(result);
                } catch (error) {
                    checkOwner();
                    await this.repairFailedCompaction(sessionId);
                    checkOwner();
                    if (options.allowFreeFallback && error instanceof CompactionProviderError && error.unavailable) {
                        if (attempt === 2) throw new Error('Compaction failed: tried three models; no available free compaction model was found.');
                        const models = await this.listModels();
                        checkOwner();
                        const next = this.pickFreeModel(models.filter(model => !attempted.has(model.fullId)));
                        const ref = next && this.parseModelRef(next.fullId);
                        if (!ref) throw new Error('Compaction failed: no alternative free model is available.');
                        selected = ref;
                        this.logUiDebug(`EXT: compaction.free-fallback | sessionId=${sessionId} | attempt=${attempt + 2} | model=${next.fullId}`);
                        continue;
                    }
                    throw error;
                }
            }
            throw new Error('Compaction failed: retry limit reached.');
        })();
        this.manualCompactions.set(sessionId, operation);
        try { return await operation; }
        finally { this.manualCompactions.delete(sessionId); }
    }

    public async fetchSessionUsage(sessionId: string): Promise<{ used: number; size: number; amount: number } | null> {
        await this.ensureServer();
        try {
            const statusMap = await this.requestJson<Record<string, any>>('GET', '/session/status');
            const status = statusMap?.[sessionId];
            if (!status || typeof status !== 'object') return null;
            const usageCarrier = status?.update || status;
            const usedRaw = usageCarrier?.used ?? status?.used;
            const sizeRaw = usageCarrier?.size ?? status?.size;
            const amountRaw = usageCarrier?.cost?.amount ?? status?.cost?.amount;
            const used = Number(usedRaw);
            const size = Number(sizeRaw);
            const amount = Number(amountRaw);
            if (!Number.isFinite(used) || !Number.isFinite(size) || size <= 0) return null;
            return {
                used: used > 0 ? used : 0,
                size,
                amount: Number.isFinite(amount) ? amount : 0
            };
        } catch {
            return null;
        }
    }

    public cancel(): void {
        const sessionId = this.currentSessionId;
        if (!sessionId) return;
        if (this.nativeBackend) { void this.abortSession(sessionId); return; }
        void this.requestJson('POST', `/session/${sessionId}/abort`, {});
    }

    public async abortSession(sessionId: string): Promise<void> {
        if (!sessionId) return;
        await this.ensureServer();
        if (this.nativeBackend) { await this.nativeBackend.sessions.interrupt(sessionId); return; }
        await this.requestJson('POST', `/session/${encodeURIComponent(sessionId)}/abort`, {});
    }

    public async dispose(): Promise<void> {
        if (this.disposePromise) return this.disposePromise;
        this.disposePromise = (async () => {
            this.invalidateBackend();
            this.promptWatchdog.dispose();
            this.normalSupervisor?.dispose();
            this.supervisorIngress?.dispose();
            this.supervisorAssistantObserver?.dispose();
            this.supervisorExperiment?.dispose();
            this.eventStream?.stop();
            while (true) {
                const pending = Array.from(this.continuationPersistBySession.values());
                if (pending.length) {
                    await Promise.allSettled(pending);
                    continue;
                }
                await Promise.resolve();
                if (!this.continuationPersistBySession.size) break;
            }
            this.resetSessionState();
            this.eventListeners.clear();
            this.serverStatusHandler = undefined;
            // GUI lifetime ends here; service lifetime requires an explicit operation.
            this.serverController.resetForWorkspaceChange();
        })();
        return this.disposePromise;
    }

    public async warmServer(): Promise<void> {
        await this.ensureServer();
    }

    private parseModels(output: string): ModelInfo[] {
        const lines = output.split(/\r?\n/);
        const models: ModelInfo[] = [];
        let currentLabel = '';
        let jsonLines: string[] = [];
        let braceCount = 0;

        const flush = () => {
            if (!jsonLines.length) return;
            const jsonText = jsonLines.join('\n');
            jsonLines = [];
            try {
                const parsed = JSON.parse(jsonText);
                const providerId = parsed.providerID || '';
                const id = parsed.id || '';
                const name = parsed.name || `${providerId}/${id}`;
                const variants = parsed.variants ? Object.keys(parsed.variants) : [];
                const fullId = currentLabel || (providerId && id ? `${providerId}/${id}` : id);
                const contextLimitRaw = parsed?.limit?.context;
                const contextLimit = Number.isFinite(Number(contextLimitRaw)) ? Number(contextLimitRaw) : undefined;
                models.push({ id, providerId, name, fullId, variants, contextLimit });
            } catch (error) {
                OpenCodeClient.outputChannel.appendLine(`[PARSE_ERR] Failed to parse model JSON`);
            }
        };

        for (const rawLine of lines) {
            const line = rawLine.trimEnd();
            const trimmed = line.trim();
            if (!trimmed && braceCount === 0) {
                continue;
            }

            if (braceCount === 0 && trimmed && !trimmed.startsWith('{')) {
                currentLabel = trimmed;
                continue;
            }

            if (trimmed.startsWith('{') || braceCount > 0) {
                jsonLines.push(line);
                for (let i = 0; i < line.length; i++) {
                    const char = line[i];
                    if (char === '{') braceCount++;
                    if (char === '}') braceCount--;
                }
                if (braceCount === 0) {
                    flush();
                }
            }
        }

        return models;
    }

    private async applyCopilotSpeedMultipliers(models: ModelInfo[]): Promise<void> {
        const hasCopilot = models.some((model) => {
            const provider = (model.providerId || '').toLowerCase();
            const fullId = (model.fullId || '').toLowerCase();
            return provider.includes('copilot') || fullId.includes('copilot');
        });
        if (!hasCopilot) return;

        const remoteSpeedMap = await this.getCopilotSpeedMultiplierCache().then((cache) => {
            const map = new Map<string, string>();
            for (const [key, value] of Object.entries(cache.multipliers || {})) {
                map.set(normalizeCopilotModelKey(key), value);
            }
            return map;
        });
        const fallbackSpeedMap = getLocalCopilotSpeedMultiplierMap();

        for (const model of models) {
            const keys = getCopilotSpeedMultiplierKeys(model);
            const speed =
                keys.map((key) => remoteSpeedMap.get(key)).find((value) => typeof value === 'string' && value.length > 0) ||
                keys.map((key) => fallbackSpeedMap.get(key)).find((value) => typeof value === 'string' && value.length > 0);
            model.speedMultiplier = speed || inferCopilotSpeedMultiplier(model) || model.speedMultiplier;
        }
    }

    private parseSessions(output: string): SessionInfo[] {
        try {
            const sessions = JSON.parse(output);
            
            if (!Array.isArray(sessions)) {
                console.error(`parseSessions error: expected array, got ${typeof sessions}`);
                return [];
            }
            
            const parsedSessions: SessionInfo[] = sessions.map((session: any) => {
                const updated = session.updated 
                    ? new Date(session.updated).toLocaleString() 
                    : '';
                
                return {
                    id: session.id || '',
                    title: session.title || '',
                    updated: updated
                };
            });
            
            const missingUpdated = parsedSessions.filter(s => !s.updated).length;
            
            OpenCodeClient.outputChannel.appendLine(
                `EXT: parseSessions summary | totalLines | ${sessions.length} | parsed | ${parsedSessions.length} | dropped | 0 | missingUpdated | ${missingUpdated}`
            );
            
            const sampleCount = Math.min(3, parsedSessions.length);
            for (let i = 0; i < sampleCount; i++) {
                const s = parsedSessions[i];
                const titlePreview = s.title.length > 50 ? s.title.substring(0, 50) + '...' : s.title;
                OpenCodeClient.outputChannel.appendLine(
                    `EXT: parseSessions sample | ${i} | ${s.id} | ${titlePreview} | ${s.updated}`
                );
            }
            
            return parsedSessions;
            
        } catch (error) {
            console.error(`parseSessions error: ${String(error)}`);
            return [];
        }
    }
}


