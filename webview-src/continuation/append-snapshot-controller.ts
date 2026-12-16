import { planAppendItemUpsert, planAppendRoot, planAssistantParentSeen, planFinalizedItems } from './append-alias-planner';

type AppendSnapshotControllerOptions = {
  resolveMessageKey(session: any, key: unknown): string | null;
  getSession(sessionId: string): any;
  postMessage(message: unknown): void;
};

export type AppendFinalizeResult = { items: any[]; changed: boolean };
export type AppendHydrationResult = { rootCount: number; appendCount: number; restoredRootUserKey: string };

export function createAppendSnapshotController(options: AppendSnapshotControllerOptions) {
  function isPersistableId(id: unknown): id is string {
    return typeof id === 'string' && id.length > 0 && !id.startsWith('local-') && !id.startsWith('tmp:');
  }

  function sanitizeItem(item: any, session: any): Record<string, unknown> | null {
    if (!item || typeof item !== 'object') return null;
    const output: Record<string, unknown> = {};
    const copyString = (name: string, maxLength = 20_000) => {
      const value = item[name];
      if (typeof value === 'string' && value.length > 0) output[name] = value.slice(0, maxLength);
    };
    copyString('clientMessageId', 512);
    copyString('status', 64);
    copyString('reason', 1_000);
    copyString('text', 20_000);
    copyString('inboxId', 512);
    copyString('delivery', 16);
    for (const key of ['appendUserMsgId', 'rootUserMsgId']) {
      const id = options.resolveMessageKey(session, item[key]) || item[key];
      if (isPersistableId(id)) output[key] = id;
    }
    for (const key of ['createdAt', 'updatedAt']) {
      if (Number.isFinite(item[key])) output[key] = item[key];
    }
    return Object.keys(output).length ? output : null;
  }

  function sanitizeItems(items: unknown, session: any): Array<Record<string, unknown>> {
    if (!Array.isArray(items)) return [];
    const output: Array<Record<string, unknown>> = [];
    const seen = new Set<unknown>();
    for (const item of items) {
      const sanitized = sanitizeItem(item, session);
      if (!sanitized) continue;
      const dedupeKey = sanitized.clientMessageId || sanitized.appendUserMsgId || `${output.length}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      output.push(sanitized);
    }
    return output;
  }

  function normalizeItemsForFinalize(items: unknown): AppendFinalizeResult {
    if (!Array.isArray(items)) return { items: [], changed: false };
    const plan = planFinalizedItems(items);
    return { items: [...plan.items], changed: plan.changed };
  }

  function normalizeSessionForFinalize(session: any): boolean {
    if (!session || !(session.messagesById instanceof Map)) return false;
    let changed = false;
    for (const message of session.messagesById.values()) {
      if (message?.role !== 'user' || !getItems(message).length) continue;
      const result = normalizeItemsForFinalize(message.meta.appendedPrompts);
      if (!result.changed) continue;
      message.meta = { ...(message.meta || {}), appendedPrompts: result.items };
      changed = true;
    }
    return changed;
  }

  function collect(session: any): any[] {
    if (!session || !(session.messagesById instanceof Map)) return [];
    const entries: any[] = [];
    const seenRoots = new Set<string>();
    for (const message of session.messagesById.values()) {
      if (message?.role !== 'user') continue;
      const items = sanitizeItems(message.meta?.appendedPrompts, session);
      if (!items.length) continue;
      const rootMessageId = options.resolveMessageKey(session, message.id) || message.id;
      if (!isPersistableId(rootMessageId)) continue;
      if (seenRoots.has(rootMessageId)) continue;
      seenRoots.add(rootMessageId);
      entries.push({ rootMessageId, appendRootUserKey: rootMessageId, meta: { appendedPrompts: items } });
    }
    return entries;
  }

  function hasProtectedInflightRoot(session: any): boolean {
    if (!session || !(session.messagesById instanceof Map)) return false;
    if (session.backendTurnInFlight !== true || session.turnFullyFinalized === true || session.canceledActiveTurn === true) return false;
    if (typeof session.finalAssistantLock?.assistantMsgId === 'string' && session.finalAssistantLock.assistantMsgId.length) return false;
    const key = session.appendRootUserKey;
    if (typeof key !== 'string' || !key.length) return false;
    for (const id of [key, options.resolveMessageKey(session, key),
      session.clientKeyToServerId?.get?.(key), session.serverIdToClientKey?.get?.(key)]) {
      if (typeof id === 'string' && id && session.messagesById.get(id)?.role === 'user') return true;
    }
    return false;
  }

  function sync(sessionId: string, reason = 'unknown'): void {
    if (typeof sessionId !== 'string' || !sessionId.length) return;
    const session = options.getSession(sessionId);
    if (!session) return;
    const roots = collect(session);
    if (!roots.length) return;
    options.postMessage({ type: 'appendSnapshotMeta', sessionId, roots, reason });
  }

  function restore(sessionId: string, session: any): AppendHydrationResult {
    if (!session || !(session.messagesById instanceof Map)) return { rootCount: 0, appendCount: 0, restoredRootUserKey: '' };
    let rootCount = 0;
    let appendCount = 0;
    let restoredRootUserKey = '';
    const protectInflightAppendRoot = hasProtectedInflightRoot(session);
    const shouldNormalizeFinalizedAppendItems = session.turnFullyFinalized === true;
    for (const message of session.messagesById.values()) {
      if (message?.role !== 'user') continue;
      let items = sanitizeItems(message.meta?.appendedPrompts, session);
      if (!items.length) continue;
      if (shouldNormalizeFinalizedAppendItems) items = normalizeItemsForFinalize(items).items;
      message.meta = { ...(message.meta || {}), appendedPrompts: items };
      rootCount++;
      appendCount += items.length;
      if (!restoredRootUserKey && isPersistableId(message.id)) {
        restoredRootUserKey = message.id;
      }
    }
    if (restoredRootUserKey && !protectInflightAppendRoot) session.appendRootUserKey = restoredRootUserKey;
    if (rootCount > 0) {
      options.postMessage({
        type: 'ui-debug',
        payload: ['[WV][APPEND_HYDRATE_META]', `sessionId=${sessionId || 'null'}`, `rootCount=${rootCount}`, `appendCount=${appendCount}`, `appendRootUserKey=${restoredRootUserKey || 'null'}`],
      });
    }
    return { rootCount, appendCount, restoredRootUserKey };
  }

  function getItems(message: any): any[] {
    return Array.isArray(message?.meta?.appendedPrompts) ? message.meta.appendedPrompts : [];
  }

  function canAppend(session: any, message: any, activeSessionId: string | null | undefined): boolean {
    if (!session || !message || message.role !== 'user' || !activeSessionId || session.canceledActiveTurn === true) return false;
    const root = message.id;
    const visible = (id:string) => session.timeline?.includes(id) && !session.hiddenSet?.has(id);
    if (session.backgroundRounds?.some((r:any) => r.sessionId === activeSessionId && r.rootId === root &&
        ['working','summarizing'].includes(r.phase) && visible(r.anchorId))) return true;
    const id = session.handoffs?.get(root);
    const scope = id && session.messagesById.get(id)?.meta?.backgroundHandoff;
    if (scope?.sessionId === activeSessionId && scope.rootId === root && scope.anchorId === id &&
        visible(root) && visible(id) && !session.backgroundRounds?.some((r:any) => r.anchorId === id)) return true;
    return session.backendTurnInFlight === true && session.turnFullyFinalized !== true && !session.finalAssistantLock?.assistantMsgId
      && Boolean(session.appendRootUserKey && message.id === session.appendRootUserKey);
  }

  function hasBlockingSubmission(message: any): boolean {
    return getItems(message).some((item) => item && item.status === 'sending');
  }

  function appendRoots(session: any) {
    return [...session.messagesById.values()].filter(m => m?.role === 'user')
      .map(m => ({ id: m.id, role: m.role, items: getItems(m) }));
  }

  function resolveRootMessage(session: any, message: any): any | null {
    if (!session?.messagesById) return null;
    const aliases: Array<[string, string]> = [];
    for (const map of [session.serverIdToClientKey, session.clientKeyToServerId, session.serverIdToKey]) for (const [from, to] of map?.entries?.() || []) if (typeof from === 'string' && typeof to === 'string') aliases.push([from, to]);
    const plan = planAppendRoot({ messages: appendRoots(session), message, appendRootUserKey: session.appendRootUserKey, lastTurnUserId: session.lastTurnUserId, aliases });
    return plan.rootId ? session.messagesById.get(plan.rootId) || null : null;
  }

  function resolveAppendItem(session: any, appendUserMsgId: unknown): { root: any; item: any } | null {
    if (!session || !(session.messagesById instanceof Map) || typeof appendUserMsgId !== 'string' || !appendUserMsgId.length) return null;
    const targetIds = new Set<string>([appendUserMsgId]);
    const resolvedTarget = options.resolveMessageKey(session, appendUserMsgId);
    if (typeof resolvedTarget === 'string' && resolvedTarget.length) targetIds.add(resolvedTarget);
    for (const root of session.messagesById.values()) {
      if (!root || root.role !== 'user') continue;
      for (const item of getItems(root)) {
        const itemId = item?.appendUserMsgId;
        if (typeof itemId !== 'string' || !itemId.length) continue;
        const resolvedItemId = options.resolveMessageKey(session, itemId);
        if (targetIds.has(itemId) || (typeof resolvedItemId === 'string' && targetIds.has(resolvedItemId))) {
          return { root, item };
        }
      }
    }
    return null;
  }

  function upsertItem(message: any, item: any): any | null {
    if (!message) return null;
    if (!message.meta) message.meta = {};
    const plan = planAppendItemUpsert(getItems(message), item);
    message.meta.appendedPrompts = [...plan.items];
    return plan.next;
  }

  function markSeenByAssistantParent(session: any, parentId: string): boolean {
    if (!session || !parentId || !(session.messagesById instanceof Map)) return false;
    const plan = planAssistantParentSeen(appendRoots(session), parentId); const root = plan.rootId ? session.messagesById.get(plan.rootId) : null;
    if (!root || !plan.changed) return false;
    for (const item of plan.items) upsertItem(root, item);
    return true;
  }

  return Object.freeze({
    sanitizeItem,
    sanitizeItems,
    normalizeItemsForFinalize,
    normalizeSessionForFinalize,
    collect,
    hasProtectedInflightRoot,
    sync,
    restore,
    getItems,
    canAppend,
    hasBlockingSubmission,
    resolveRootMessage,
    resolveAppendItem,
    upsertItem,
    markSeenByAssistantParent,
  });
}
