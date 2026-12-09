import { createHmac, timingSafeEqual } from 'node:crypto';

export interface NativeReceipt {
  schemaVersion: 1;
  integrationId: string;
  parentSessionId: string;
  rootId: string;
  assistantId: string;
  callId: string;
  childSessionId: string;
  taskId: string;
  attemptId: string;
  alertId: string;
  messageId: string;
}
const invalid = (): never => { throw new Error('Invalid native supervision identity'); };
export function parseNativeReceipt(value: unknown): NativeReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  const r = value as Record<string, unknown>;
  const fields = ['integrationId','parentSessionId','rootId','assistantId','callId','childSessionId','taskId','attemptId','alertId','messageId'];
  if (r.schemaVersion !== 1 || Object.keys(r).length !== fields.length + 1 || fields.some(k => typeof r[k] !== 'string' || !/^[A-Za-z0-9_-]{1,180}$/.test(r[k] as string))) return invalid();
  for (const k of ['parentSessionId','childSessionId']) if (!(r[k] as string).startsWith('ses_')) return invalid();
  for (const k of ['rootId','assistantId','messageId']) if (!(r[k] as string).startsWith('msg_')) return invalid();
  return Object.fromEntries(['schemaVersion', ...fields].map(k => [k,r[k]])) as unknown as NativeReceipt;
}

/** Shared trust boundary. Neither synthetic metadata nor message text grants authority. */
export function nativeSignatureCodec<T>(integrationId: string, key: string, domain: 'ledger' | 'receipt', parse: (value: unknown) => T) {
  if (!/^[a-f0-9]{64}$/.test(integrationId) || !/^[a-f0-9]{64}$/.test(key)) return invalid();
  const sign = (payload: T) => createHmac('sha256', Buffer.from(key, 'hex')).update(`supervisor/native/${domain}/v1\0${integrationId}\0`).update(JSON.stringify(payload)).digest('hex');
  return {
    encode(value: T) { const payload = parse(value); return { payload, signature: sign(payload) }; },
    decode(value: unknown): T {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
      const r = value as Record<string, unknown>;
      if (Object.keys(r).length !== 2 || typeof r.signature !== 'string' || !/^[a-f0-9]{64}$/.test(r.signature)) return invalid();
      const payload = parse(r.payload);
      if (!timingSafeEqual(Buffer.from(sign(payload), 'hex'), Buffer.from(r.signature, 'hex'))) return invalid();
      return payload;
    },
  };
}
