import { stripReplyMetadata } from '../../src/association/ReplyMetadata';
import { renderSubagentCards } from './subagent-cards';
import { patchSubagentTools } from './subagent-tool-renderer';
import { buildChatPressureAttribution } from './chat-pressure-attribution';
import { decideChatWindowAdaptivePolicy } from './chat-window-adaptive-policy';
import { classifyChatWindowIntegrity, planChatWindowContainment } from './chat-window-budget-plan';
import { getSafeShellSpec } from './safe-shell-spec';
import { deriveRenderUnits } from './render-units';
import { presentationFingerprint } from './presentation-fingerprint';
import { planReconciliation } from './reconcile-planner';
import { restoreKeyedScrollAnchor, restoreScrollAnchor } from './scroll-anchor-model';
import { createTanStackVirtualAdapter } from './tanstack-virtual-adapter';
import { createLocalHistoryPresentationController, deriveLocalOlderPresentation, normalizeHydrationCoverage } from './local-history-window';
import { createMarkdownController } from './markdown-controller';
import { renderMessageElement } from './message-renderer';
import { confirmMessageUndo } from './undo-exclusion-confirmation';

export const RENDERING_FACADE_VERSION = 1 as const;

export function throwSourceMapTestError(): never {
  throw new Error('OC_RENDERING_SOURCE_MAP_TEST');
}

const facadeBase = {
  version: RENDERING_FACADE_VERSION,
  deriveRenderUnits,
  presentationFingerprint,
  planReconciliation,
  restoreScrollAnchor,
  restoreKeyedScrollAnchor,
  createTanStackVirtualAdapter,
  createLocalHistoryPresentationController,
  deriveLocalOlderPresentation,
  normalizeHydrationCoverage,
  throwSourceMapTestError,
  buildChatPressureAttribution,
};

const hiddenCapability = (value: unknown): PropertyDescriptor => ({
  value,
  enumerable: false,
  writable: false,
  configurable: false,
});

const facade = Object.freeze(Object.defineProperties(facadeBase, {
  stripReplyMetadata: hiddenCapability(stripReplyMetadata),
  getSafeShellSpec: hiddenCapability(getSafeShellSpec),
  planChatWindowContainment: hiddenCapability(planChatWindowContainment),
  classifyChatWindowIntegrity: hiddenCapability(classifyChatWindowIntegrity),
  decideChatWindowAdaptivePolicy: hiddenCapability(decideChatWindowAdaptivePolicy),
  createMarkdownController: hiddenCapability(createMarkdownController),
  renderMessageElement: hiddenCapability(renderMessageElement),
  confirmMessageUndo: hiddenCapability(confirmMessageUndo),
  patchSubagentTools: hiddenCapability(patchSubagentTools),
  renderSubagentCards: hiddenCapability(renderSubagentCards),
})) as typeof facadeBase
  & { readonly stripReplyMetadata: typeof stripReplyMetadata }
  & { readonly getSafeShellSpec: typeof getSafeShellSpec }
  & { readonly planChatWindowContainment: typeof planChatWindowContainment }
  & { readonly classifyChatWindowIntegrity: typeof classifyChatWindowIntegrity }
  & { readonly decideChatWindowAdaptivePolicy: typeof decideChatWindowAdaptivePolicy }
  & { readonly createMarkdownController: typeof createMarkdownController }
  & { readonly renderMessageElement: typeof renderMessageElement }
  & { readonly confirmMessageUndo: typeof confirmMessageUndo }
  & { readonly patchSubagentTools: typeof patchSubagentTools }
  & { readonly renderSubagentCards: typeof renderSubagentCards };

declare global {
  interface Window {
    __ocRendering?: typeof facade;
  }
}

window.__ocRendering = facade;
