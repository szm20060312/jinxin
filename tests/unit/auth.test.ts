import { afterEach, expect, it, vi } from 'vitest';
import { onRequest } from '../../edge-functions/api/auth/[[default]].js';

afterEach(() => vi.unstubAllGlobals());

it('隔离 KV 注册、规范用户名、会话到期与注销', async () => {
  const data = new Map<string, string>();
  vi.stubGlobal('jinxin_kv', {
    get: async (key: string, type: string) => data.has(key) ? type === 'json' ? JSON.parse(data.get(key)!) : data.get(key) : null,
    put: async (key: string, value: string) => { data.set(key, value); },
  });
  const request = (route: string, payload: object) => onRequest({ request: new Request('https://example.invalid/api/auth/' + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  }) });
  expect((await request('register', { username: 'TestUser', password: 'test-Mock-123' })).status).toBe(201);
  expect((await request('register', { username: 'testuser', password: 'different' })).status).toBe(409);
  const login = await (await request('login', { username: 'testuser', password: 'test-Mock-123' })).json();
  expect(login.username).toBe('TestUser');
  expect((await request('session', { token: login.token })).status).toBe(200);
  expect((await request('logout', { token: login.token })).status).toBe(200);
  expect((await request('session', { token: login.token })).status).toBe(401);
  const session = await (await request('login', { username: 'TestUser', password: 'test-Mock-123' })).json();
  data.set('session:' + session.token, JSON.stringify({ username: 'TestUser', expiresAt: Date.now() - 1 }));
  expect((await request('session', { token: session.token })).status).toBe(401);
});
