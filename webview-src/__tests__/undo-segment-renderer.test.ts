import { segmentDisplayMembers } from '../undo/segment-display-members';
import { renderMessageElement, MessageRendererHost } from '../rendering/message-renderer';
import * as vm from 'vm';
const { extractCurrentMainFunction } = require('../../scripts/chat-window-adaptive-range-harness');

class Element {
  className = ''; textContent = ''; disabled = false; dataset = {};
  hidden = false;
  attributes = new Map<string, string>();
  childNodes: Element[] = [];
  listeners = new Map<string, () => void>();
  appendChild(child: Element) { this.childNodes.push(child); return child; }
  addEventListener(type: string, listener: () => void) { this.listeners.set(type, listener); }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
}

function fixture() {
  const segment = { noticeKey: 'undo:A', anchorMsgId: 'msg_a', endMsgId: 'msg_d', collapsed: false,
    restoreAllowed: true, memberMsgIds: ['msg_a', 'msg_b', 'msg_c', 'msg_d'],
    mergedInvalidSegments: [{ noticeKey: 'undo:old', memberMsgIds: ['msg_b', 'msg_c'], restoreAllowed: false }] };
  const session = { segmentsByNoticeKey: new Map([['undo:A', segment]]),
    messagesById: new Map(segment.memberMsgIds.map(id => [id, { id }])) };
  let root: Element;
  const host = { activeSessionId: 'ses_A', getSessionState: () => session, getSessionOrNull: () => session,
    vscode: { postMessage: jest.fn() }, appendChatRenderRoot: (node: Element) => { root = node; return true; },
    renderNestedMessageElement: (message: { id: string }) => Object.assign(new Element(), { textContent: message.id }),
    renderNestedInvalidSegmentElement: (_session: unknown, child: { noticeKey: string }) =>
      Object.assign(new Element(), { textContent: child.noticeKey }),
    sanitizeMergedSegmentSnapshot: (child: unknown) => child,
    handleRestoreSegment: jest.fn(), toggleUndoSegmentPlaceholder: jest.fn(),
    invalidateKeyedChatUnitPresentation: jest.fn(), requestRerender: jest.fn(),
  };
  const render = () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => new Element() } });
    try { renderMessageElement(host as unknown as MessageRendererHost, {
      id: 'system:undo-seg:undo:A', sessionId: 'ses_A', role: 'system', meta: { kind: 'undoSegmentPlaceholder', noticeKey: 'undo:A' },
    }, new Set()); } finally {
      if (original) Object.defineProperty(globalThis, 'document', original);
      else Reflect.deleteProperty(globalThis, 'document');
    }
    return root!;
  };
  return { host, session, segment, render };
}

test('expanded nested discarded ranges occupy their original position without duplicate messages', () => {
  const f = fixture(), root = f.render();
  const body = root.childNodes[0].childNodes[0].childNodes.find(node => node.className === 'reverted-segment-body')!;
  expect(body.childNodes.map(node => node.textContent)).toEqual(['msg_a', 'undo:old', 'msg_d']);
});

test('a segment button retains the message owner when selection changes before the click', () => {
  const f = fixture(), root = f.render();
  const header = root.childNodes[0].childNodes[0].childNodes[0];
  const actions = header.childNodes[1];
  f.host.activeSessionId = 'ses_B';
  actions.childNodes[0].listeners.get('click')!();
  expect(f.host.handleRestoreSegment).toHaveBeenCalledWith('ses_A', 'undo:A');
});

test('active turns disable restore while keeping segment expansion available', () => {
  const f = fixture(); Object.assign(f.session, { backendTurnInFlight: true });
  const actions = f.render().childNodes[0].childNodes[0].childNodes[0].childNodes[1];
  expect(actions.childNodes[0].disabled).toBe(true);
  expect(actions.childNodes[1].disabled).toBe(false);
});

test('discarded nested messages remain inspectable inside their card and can collapse again', () => {
  const context = vm.createContext({ window: { __ocUndo: { segmentDisplayMembers } }, document: { createElement: () => new Element() },
    renderNestedMessageElement: (message: { id: string }) => Object.assign(new Element(), { textContent: message.id }) });
  vm.runInContext(`${extractCurrentMainFunction('    function renderNestedInvalidSegmentElement(')}
    this.render = renderNestedInvalidSegmentElement;`, context);
  const card: Element = context.render({ timeline: ['msg_a', 'msg_b'], messagesById: new Map([['msg_a', { id: 'msg_a' }], ['msg_b', { id: 'msg_b' }]]) },
    { memberMsgIds: ['msg_a', 'msg_b'], restoreAllowed: false });
  const toggle = card.childNodes[0].childNodes[1];
  expect(toggle.attributes.get('aria-expanded')).toBe('false');
  toggle.listeners.get('click')!();
  const body = card.childNodes[card.childNodes.length - 1];
  expect(body.childNodes.map(node => node.textContent)).toEqual(['msg_a', 'msg_b']);
  expect(toggle.attributes.get('aria-expanded')).toBe('true');
  toggle.listeners.get('click')!();
  expect(body.hidden).toBe(true);
  toggle.listeners.get('click')!();
  expect(body.hidden).toBe(false);
  expect(body.childNodes).toHaveLength(2);
});

 test('expanded segments include derived reply artifacts without leaking interleaved tasks', () => {
  const f = fixture();
  Object.assign(f.session, { timeline: ['msg_a', 'msg_prior', 'msg_b', 'msg_c', 'msg_d', 'card_A', 'msg_foreign'],
    backgroundRounds: [{rootId:'msg_a',anchorId:'msg_prior',replyId:'msg_d'}] });
  for (const id of ['msg_prior', 'card_A', 'msg_foreign']) f.session.messagesById.set(id, { id });
  Object.assign(f.session.messagesById.get('card_A')!, {meta:{kind:'changeList',rootUserMessageId:'msg_a'}});
  Object.assign(f.host, {segmentDisplayMembers});
  const body=f.render().childNodes[0].childNodes[0].childNodes.find(n=>n.className==='reverted-segment-body')!;
  expect(body.childNodes.map(n=>n.textContent)).toEqual(['msg_a','msg_prior','undo:old','msg_d','card_A']);
  expect(f.segment.memberMsgIds).toEqual(['msg_a','msg_b','msg_c','msg_d']);
 });

test('nested fold state and child order persist under the captured session owner',()=>{
 const grand={noticeKey:'grand',memberMsgIds:['msg_b'],restoreAllowed:false,collapsed:false};
 const child={noticeKey:'child',memberMsgIds:['msg_a','msg_b'],restoreAllowed:true,collapsed:false,mergedInvalidSegments:[grand]};
 const saved={noticeKey:'outer',mergedInvalidSegments:[child]};
 const session={timeline:['msg_a','msg_b'],messagesById:new Map([['msg_a',{id:'msg_a'}],['msg_b',{id:'msg_b'}]]),segmentsByNoticeKey:new Map([['outer',saved]])};
 const post=jest.fn();const context=vm.createContext({activeSessionId:'ses_A',vscode:{postMessage:post},window:{__ocUndo:{segmentDisplayMembers}},document:{createElement:()=>new Element()},
 renderNestedMessageElement:(message:{id:string})=>Object.assign(new Element(),{textContent:message.id})});
 vm.runInContext(`${extractCurrentMainFunction('    function renderNestedInvalidSegmentElement(')} this.render=renderNestedInvalidSegmentElement;`,context);
 const card:Element=context.render(session,JSON.parse(JSON.stringify(child)));
 const body=card.childNodes[card.childNodes.length-1];
 expect(body.childNodes[0].textContent).toBe('msg_a');expect(body.childNodes[1].className).toContain('nested-invalid');expect(body.childNodes).toHaveLength(2);
 context.activeSessionId='ses_B';const toggle=card.childNodes[0].childNodes[1];toggle.listeners.get('click')!();
 expect(child.collapsed).toBe(true);expect(grand.collapsed).toBe(false);
 expect(post).toHaveBeenCalledWith(expect.objectContaining({type:'undoSegmentUpsert',sessionId:'ses_A',segment:saved}));
});
