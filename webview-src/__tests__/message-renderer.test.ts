import fs from 'fs';
import path from 'path';
import { renderMessageElement } from '../rendering/message-renderer';

const render = renderMessageElement as (host: any, message: any, renderedSet: Set<string>) => void;

describe('message renderer module', () => {
  test('main keeps a live host facade instead of duplicating renderer behavior', () => {
    const source = fs.readFileSync(path.join(process.cwd(), 'media', 'main.js'), 'utf8');
    expect(source).toContain('const renderMessageElementHost = Object.freeze({');
    expect(source).toContain('get activeSessionId() { return activeSessionId; }');
    const wrapper=source.slice(source.indexOf('function renderMessageElement(message, renderedSet)'),source.indexOf('function updateLiveAssistantProcessingTimes('));
    expect(wrapper).toContain('window.__ocContinuation.projectBackgroundMessage(session, message)');
    expect(wrapper).toContain('return window.__ocRendering.renderMessageElement(renderMessageElementHost, projected, renderedSet);');
    expect(wrapper).not.toContain('createElement(');
  });

  test('preserves duplicate suppression before any host state is read', () => {
    const rendered = new Set(['message-a']);
    const warn = jest.fn();
    const host = new Proxy({ logWarning: warn }, { get: (target, key) => {
      if (key === 'logWarning') return target.logWarning;
      throw new Error('host accessed');
    } });
    expect(() => render(host, { id: 'message-a' }, rendered)).not.toThrow();
    expect(warn).toHaveBeenCalledWith('[Render] duplicate message skipped', 'message-a');
  });

  test('delegates changelist rendering and appends exactly one root', () => {
    const root = { id: 'change-root' };
    const append = jest.fn();
    const host = {
      activeSessionId: 'session-a',
      getSessionState: () => ({}),
      changeListRenderer: { render: () => root },
      appendChatRenderRoot: append,
    };
    render(host, { id: 'change-a', role: 'system', meta: { kind: 'changeList' } }, new Set());
    expect(append).toHaveBeenCalledTimes(1);
    expect(append).toHaveBeenCalledWith(root);
  });

  test('returns when changelist rendering produces no root', () => {
    const append = jest.fn();
    const host = {
      activeSessionId: 'session-a',
      getSessionState: () => ({}),
      changeListRenderer: { render: () => null },
      appendChatRenderRoot: append,
    };

    expect(() => render(host, {
      id: 'change-empty', role: 'system', meta: { kind: 'changeList' },
    }, new Set())).not.toThrow();
    expect(append).not.toHaveBeenCalled();
  });

  test('returns before appending a blank user message', () => {
    const append = jest.fn();
    const createElement = jest.fn(() => ({
      classList: { add: jest.fn() },
      dataset: {},
      appendChild: jest.fn(),
    }));
    const previousDocument = (global as any).document;
    (global as any).document = { createElement };
    const host = {
      activeSessionId: 'session-a',
      getSessionState: () => ({}),
      stripAttachmentManifest: (text: string) => text,
      stripSystemInjections: (text: string) => text,
      appendMessageToChat: append,
    };

    try {
      render(host, { id: 'blank-user', role: 'user', text: '   ' }, new Set());
      expect(append).not.toHaveBeenCalled();
      expect(createElement).toHaveBeenCalledTimes(2);
    } finally {
      (global as any).document = previousDocument;
    }
  });
});
