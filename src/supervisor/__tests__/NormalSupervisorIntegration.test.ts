import { SupervisorReader } from '../SupervisorReader';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { NormalSupervisorIntegration } from '../NormalSupervisorIntegration';
import { connectionProof, serviceAuthenticationProof, signConnectionLease, type ConnectionLease } from '../normal-connection-protocol';
import { normalIdentityCodec } from '../normal-identity-protocol';
import type { NormalLaunch } from '../normal-launch-protocol';
import type { ServerConnection } from '../../transport/OpenCodeHttpClient';
import type { NotificationIdentity } from '../notification-identity-protocol';

describe('normal supervisor enable and durable classification boundary', () => {
    let root = '';
    afterEach(async () => { jest.useRealTimers(); if (root) await rm(root, { recursive: true, force: true }); });
    async function setup(now: () => number = () => 1000) {
        const lab = join(process.cwd(), '.lab'); await mkdir(lab, { recursive: true });
        root = await realpath(await mkdtemp(join(lab, 'gui-normal-supervisor-')));
        await mkdir(join(root, 'identities'));
        const binding = { integrationId: '11'.repeat(32), serviceId: '22'.repeat(32), workspace: 'd:/trial', serviceOrigin: 'http://127.0.0.1:42001' };
        const authHeader = `Basic ${Buffer.from('opencode:test-only').toString('base64')}`;
        const launchKey = '33'.repeat(32);
        const launch: NormalLaunch = { schemaVersion: 1, kind: 'normal-gui-launch', binding, launchKey,
            identityKey: '44'.repeat(32), privateDirectory: root, authenticationProof: serviceAuthenticationProof(launchKey, binding, authHeader) };
        const lease: ConnectionLease = { schemaVersion: 1, kind: 'normal-gui', ...binding, instanceId: '55'.repeat(32),
            bridgeOrigin: 'http://127.0.0.1:54321', pluginVersion: '0.1.0', opencodeVersion: '1.18.29', issuedAt: 1000, expiresAt: 61000 };
        const service: ServerConnection = { host: '127.0.0.1', port: 42001, baseUrl: binding.serviceOrigin, authHeader,
            lock: { workspaceRoot: 'd:/trial', port: 42001, password: 'test-only', updatedAt: '' } };
        const signed = signConnectionLease(lease, launchKey);
        await writeFile(join(root, `${binding.serviceId}.json`), JSON.stringify(signed));
        const fetcher = jest.fn(async (url: string) => {
            if (url.endsWith('/global/health')) return Response.json({ healthy: true, version: '1.18.29' });
            const parsed = new URL(url);
            if (parsed.pathname === '/v1/identity') return new Response(JSON.stringify({ lease: signed,
                proof: connectionProof(launchKey, lease, parsed.searchParams.get('challenge')!) }));
            return new Response(JSON.stringify({ schemaVersion: 2, kind: 'normal-gui-view', integrationId: binding.integrationId,
                serviceId: binding.serviceId, scope: 'registered_tasks_only', instanceId: lease.instanceId,
                revision: 1, pluginVersion: '0.1.0', openCodeVersion: '1.18.29', observedAt: new Date(1000).toISOString(),
                parentSessionId: parsed.searchParams.get('parentSessionId'), tasks: [], executions: [], notifications: [], notificationIdentities: [] }));
        });
        const store = { forConnection: jest.fn(async () => launch) };
        const owner = new NormalSupervisorIntegration(store, async () => service, fetcher as typeof fetch, now);
        return { owner, store, fetcher, launch, lease };
    }

    test('healthy polls reuse authentication while validating each persisted lease and refreshing periodically', async () => {
        let now = 1000;
        const { owner, fetcher } = await setup(() => now);
        owner.setEnabled(true);
        for (let i = 0; i < 4; i++) expect((await owner.read('ses_A')).status).toBe('observed');
        const count = (path: string) => fetcher.mock.calls.filter(([url]) => new URL(url).pathname === path).length;
        expect(count('/global/health')).toBe(1);
        expect(count('/v1/identity')).toBe(1);
        expect(count('/v1/snapshot')).toBe(4);
        now = 12000;
        expect((await owner.read('ses_A')).status).toBe('observed');
        expect(count('/v1/identity')).toBe(2);
        owner.dispose();
    });

    test('an expired or tampered local lease cannot use cached authentication', async () => {
        let now = 1000;
        const { owner, fetcher, launch } = await setup(() => now);
        owner.setEnabled(true);
        expect((await owner.read('ses_A')).status).toBe('observed');
        now = 62000;
        const calls = fetcher.mock.calls.length;
        expect((await owner.read('ses_A')).status).toBe('unavailable');
        expect(fetcher).toHaveBeenCalledTimes(calls);
        expect(owner.diagnostic()).toBe('plugin_lease_validation');
        now = 1000;
        await writeFile(join(root, `${launch.binding.serviceId}.json`), JSON.stringify({ invalid: true }));
        expect((await owner.read('ses_A')).status).toBe('unavailable');
        expect(fetcher).toHaveBeenCalledTimes(calls);
        owner.dispose();
    });

    test('a transient snapshot failure reauthenticates and recovers without restarting a service', async () => {
        let now = 1000;
        const { owner, fetcher } = await setup(() => now);
        const original = fetcher.getMockImplementation()!;
        let fail = true;
        fetcher.mockImplementation(async (url: string) => {
            if (new URL(url).pathname === '/v1/snapshot' && fail) { fail = false; return new Response('', { status: 503 }); }
            return original(url);
        });
        owner.setEnabled(true);
        expect((await owner.read('ses_A')).status).toBe('unavailable');
        now = 2001;
        expect((await owner.read('ses_A')).status).toBe('observed');
        expect(owner.status()).toBe('connected');
        expect(fetcher.mock.calls.filter(([url]) => new URL(url).pathname === '/v1/identity')).toHaveLength(2);
        owner.dispose();
    });

    test('a changed plugin instance in persisted discovery forces a new proof before observation', async () => {
        const { owner, fetcher, launch, lease } = await setup();
        owner.setEnabled(true);
        expect((await owner.read('ses_A')).status).toBe('observed');
        const next = { ...lease, instanceId: '77'.repeat(32) };
        await writeFile(join(root, `${launch.binding.serviceId}.json`), JSON.stringify(signConnectionLease(next, launch.launchKey)));
        // The old bridge still answers, but its proof must not pass for the new instance.
        expect((await owner.read('ses_A')).status).toBe('unavailable');
        expect(fetcher.mock.calls.filter(([url]) => new URL(url).pathname === '/v1/identity')).toHaveLength(2);
        expect(fetcher.mock.calls.filter(([url]) => new URL(url).pathname === '/v1/snapshot')).toHaveLength(1);
        owner.dispose();
    });

    test('overlapping reads share fresh evidence without declaring the authenticated connection disconnected', async () => {
        const { owner, fetcher } = await setup();
        const original = fetcher.getMockImplementation()!;
        let started!: () => void, release!: (response: Response) => void;
        const reading = new Promise<void>(resolve => { started = resolve; });
        fetcher.mockImplementation(async (url: string) => {
            if (new URL(url).pathname !== '/v1/snapshot') return original(url);
            started(); return new Promise<Response>(resolve => { release = resolve; });
        });
        owner.setEnabled(true);
        const pending = owner.read('ses_A'); await reading;
        let joined!: () => void;
        const joining = new Promise<void>(resolve => { joined = resolve; });
        const originalRead = SupervisorReader.prototype.read;
        const readSpy = jest.spyOn(SupervisorReader.prototype, 'read').mockImplementation(function (this: SupervisorReader, id: string) { joined(); return originalRead.call(this, id); });
        const overlapping = owner.read('ses_A');
        await joining;
        readSpy.mockRestore();
        expect(owner.status()).toBe('connected');
        release(await original('http://127.0.0.1:54321/v1/snapshot?parentSessionId=ses_A'));
        expect((await pending).status).toBe('observed');
        expect((await overlapping).status).toBe('observed');
        owner.dispose();
    });

    test('instance replacement during a snapshot rejects the old response and reconnects to fresh evidence', async () => {
        const { owner, fetcher, launch, lease } = await setup();
        owner.setEnabled(true);
        expect((await owner.read('ses_A')).status).toBe('observed');
        const original = fetcher.getMockImplementation()!;
        const next = { ...lease, instanceId: '88'.repeat(32) };
        const signed = signConnectionLease(next, launch.launchKey);
        fetcher.mockImplementation(async (url: string) => {
            if (new URL(url).pathname === '/v1/snapshot') await writeFile(join(root, `${launch.binding.serviceId}.json`), JSON.stringify(signed));
            return original(url);
        });
        expect((await owner.read('ses_A')).status).toBe('unavailable');
        expect(owner.diagnostic()).toBe('launch_recheck_failed');
        fetcher.mockImplementation(async (url: string) => {
            const parsed = new URL(url);
            if (parsed.pathname === '/v1/identity') return Response.json({ lease: signed,
                proof: connectionProof(launch.launchKey, next, parsed.searchParams.get('challenge')!) });
            const response = await original(url);
            if (parsed.pathname !== '/v1/snapshot') return response;
            return Response.json({ ...await response.json(), instanceId: next.instanceId });
        });
        expect((await owner.read('ses_A')).status).toBe('observed');
        expect(owner.status()).toBe('connected');
        owner.dispose();
    });

    test('a successful handshake with invalid snapshot reports the snapshot failure stage', async () => {
        const { owner, fetcher } = await setup();
        const original = fetcher.getMockImplementation()!;
        fetcher.mockImplementation(async (url: string) => new URL(url).pathname === '/v1/snapshot'
            ? new Response(JSON.stringify({ invalid: true })) : original(url));
        owner.setEnabled(true);
        expect((await owner.read('ses_A')).status).toBe('unavailable');
        expect(owner.status()).toBe('disconnected');
        expect(owner.diagnostic()).toBe('plugin_snapshot_read');
        owner.dispose();
    });

    test('default off performs no network reads; disabling preserves signed history classification', async () => {
        const { owner, fetcher, launch } = await setup();
        expect(owner.status()).toBe('disabled');
        expect((await owner.read('ses_A')).status).toBe('unavailable');
        expect(fetcher).not.toHaveBeenCalled();
        const identity: NotificationIdentity = { schemaVersion: 1, isolationId: launch.binding.integrationId,
            instanceId: 'old-instance', taskId: 'task_1', attemptId: 'attempt_1', parentSessionId: 'ses_A', childSessionId: 'ses_child',
            notificationId: 'notice_1', eventId: 'event_1', messageId: 'msg_notice' };
        await writeFile(join(root, 'identities', 'msg_notice.json'), JSON.stringify(normalIdentityCodec(launch.binding.integrationId, launch.identityKey).encode(identity)));
        owner.setEnabled(true);
        expect((await owner.read('ses_A')).status).toBe('observed');
        expect(owner.status()).toBe('connected');
        owner.setEnabled(false);
        const calls = fetcher.mock.calls.length;
        expect(await owner.lookupNotification('ses_A', 'msg_notice')).toEqual(identity);
        expect(await owner.lookupNotification('ses_B', 'msg_notice')).toBeUndefined();
        expect(await owner.lookupNotification('ses_A', 'msg_real_user')).toBeUndefined();
        expect((await owner.read('ses_A')).status).toBe('unavailable');
        expect(fetcher).toHaveBeenCalledTimes(calls);
        expect(owner.status()).toBe('disabled');
        owner.dispose();
        expect(owner.knownNotification('ses_A', 'msg_notice')).toBeUndefined();
    });

    test('live disable cannot downgrade an in-flight signed classification to a user message', async () => {
        const { owner, store, launch, fetcher } = await setup();
        const identity: NotificationIdentity = { schemaVersion: 1, isolationId: launch.binding.integrationId,
            instanceId: 'old-instance', taskId: 'task_1', attemptId: 'attempt_1', parentSessionId: 'ses_A', childSessionId: 'ses_child',
            notificationId: 'notice_1', eventId: 'event_1', messageId: 'msg_notice' };
        await writeFile(join(root, 'identities', 'msg_notice.json'), JSON.stringify(normalIdentityCodec(launch.binding.integrationId, launch.identityKey).encode(identity)));
        let release!: (value: NormalLaunch) => void;
        store.forConnection.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
        owner.setEnabled(true);
        const classifying = owner.lookupNotification('ses_A', 'msg_notice');
        await Promise.resolve(); await Promise.resolve();
        owner.setEnabled(false);
        release(launch);
        expect(await classifying).toEqual(identity);
        expect(fetcher).not.toHaveBeenCalled();
        owner.dispose();
    });

    test('reloaded disabled history never depends on live service authentication', async () => {
        const { owner: original, launch } = await setup(); original.dispose();
        const identity: NotificationIdentity = { schemaVersion: 1, isolationId: launch.binding.integrationId,
            instanceId: 'old-instance', taskId: 'task_1', attemptId: 'attempt_1', parentSessionId: 'ses_A', childSessionId: 'ses_child',
            notificationId: 'notice_1', eventId: 'event_1', messageId: 'msg_notice' };
        await writeFile(join(root, 'identities', 'msg_notice.json'), JSON.stringify(normalIdentityCodec(launch.binding.integrationId, launch.identityKey).encode(identity)));
        const forConnection = jest.fn(async () => undefined), fetcher = jest.fn();
        const owner = new NormalSupervisorIntegration({ forConnection, forHistory: async () => ({ integrationId: launch.binding.integrationId,
            identityKey: launch.identityKey, privateDirectory: root }) }, async () => ({ host: '127.0.0.1', port: 42002,
            baseUrl: 'http://127.0.0.1:42002', authHeader: 'different-current-auth',
            lock: { workspaceRoot: 'd:/trial', port: 42002, password: '', updatedAt: '' } }), fetcher as typeof fetch);
        expect(await owner.lookupNotification('ses_A', 'msg_notice')).toEqual(identity);
        expect(forConnection).not.toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled();
        expect(owner.status()).toBe('disabled'); owner.dispose();
    });

    test('disable fences a late handshake before reader creation', async () => {
        const { owner, store, launch, fetcher } = await setup();
        let release!: (value: NormalLaunch) => void;
        store.forConnection.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
        owner.setEnabled(true);
        const reading = owner.read('ses_A');
        await Promise.resolve(); await Promise.resolve();
        owner.setEnabled(false);
        release(launch);
        expect((await reading).status).toBe('unavailable');
        expect(owner.status()).toBe('disabled');
        expect(fetcher).not.toHaveBeenCalled();
        owner.dispose();
    });

    test('another window replacing the launch while reading rejects the old observation', async () => {
        const { owner, store, launch } = await setup();
        store.forConnection.mockResolvedValueOnce(launch).mockResolvedValue({ ...launch,
            binding: { ...launch.binding, serviceId: '66'.repeat(32) } });
        owner.setEnabled(true);
        expect((await owner.read('ses_A')).status).toBe('unavailable');
        expect(owner.status()).toBe('disconnected');
        owner.dispose();
    });

    test('bounded metadata failure does not create additional subscriptions or retry loops', async () => {
        const { owner, store, fetcher } = await setup();
        jest.useFakeTimers();
        store.forConnection.mockImplementation(() => new Promise(() => undefined));
        owner.setEnabled(true);
        const reading = owner.read('ses_A');
        await jest.advanceTimersByTimeAsync(2500);
        expect((await reading).status).toBe('unavailable');
        expect(owner.status()).toBe('disconnected');
        expect((await owner.read('ses_A')).status).toBe('unavailable');
        expect(store.forConnection).toHaveBeenCalledTimes(1);
        owner.dispose();
        await jest.advanceTimersByTimeAsync(10000);
        expect(fetcher).not.toHaveBeenCalled();
        expect(jest.getTimerCount()).toBe(0);
    });
});
