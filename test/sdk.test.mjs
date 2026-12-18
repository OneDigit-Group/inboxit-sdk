import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { InboxIt, InboxItAgent, InboxItError } from '@inboxit/inboxit-sdk';

async function localServer(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

async function readJson(request) {
  let text = '';
  for await (const chunk of request) text += chunk;
  return JSON.parse(text);
}

function reply(response, status, body, headers = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  response.end(JSON.stringify(body));
}

test('workspace calls send only the intended fields, scopes and idempotency header', async t => {
  const received = [];
  const origin = await localServer(t, async (request, response) => {
    received.push({
      method: request.method, url: request.url, token: request.headers.authorization,
      workspace: request.headers['x-workspace-id'], key: request.headers['idempotency-key'],
      data: request.method === 'POST' ? await readJson(request) : undefined,
    });
    reply(response, 200, { id: 'box' });
  });
  const client = new InboxIt({ apiKey: 'fixture-key', workspaceId: 'workspace', origin });
  await client.createTestInbox({ name: 'Signup', ttlSeconds: 600 }, { idempotencyKey: 'signup-1' });
  await client.startEmailWait('box', { subject: 'Welcome', timeoutSeconds: 20 });
  await client.verifyEmail('person@example.test', { idempotencyKey: 'check-1' });
  assert.deepEqual(received, [
    { method: 'POST', url: '/api/v2/testing/inboxes', token: 'Bearer fixture-key', workspace: 'workspace',
      key: 'signup-1', data: { name: 'Signup', ttl_seconds: 600 } },
    { method: 'POST', url: '/api/v2/testing/inboxes/box/wait', token: 'Bearer fixture-key', workspace: 'workspace',
      key: undefined, data: { subject: 'Welcome', timeout_seconds: 20 } },
    { method: 'POST', url: '/api/v2/email-verifications', token: 'Bearer fixture-key', workspace: 'workspace',
      key: 'check-1', data: { email: 'person@example.test' } },
  ]);
  assert.throws(() => client.getEmailWait('../secret'), TypeError);
  assert.throws(() => client.verifyEmail('person@example.test', { idempotencyKey: 'bad key' }), TypeError);
});

test('agent calls only read and use their token to select the workspace', async t => {
  const received = [];
  const origin = await localServer(t, (request, response) => {
    received.push([request.method, request.url, request.headers.authorization, request.headers['x-workspace-id']]);
    reply(response, 200, { messages: [], next_before: null });
  });
  const agent = new InboxItAgent({ agentToken: 'fixture-agent', origin });
  await agent.listInboxes();
  await agent.listMessages('box', { limit: 12, before: '123', method: 'POST' });
  await agent.getMessage('box', '22');
  assert.deepEqual(received, [
    ['GET', '/api/v2/agents/runtime/inboxes', 'Bearer fixture-agent', undefined],
    ['GET', '/api/v2/agents/runtime/inboxes/box/messages?limit=12&before=123', 'Bearer fixture-agent', undefined],
    ['GET', '/api/v2/agents/runtime/inboxes/box/messages/22', 'Bearer fixture-agent', undefined],
  ]);
  assert.throws(() => agent.getMessage('box', '%2Fhidden'), TypeError);
});

test('API errors preserve status and code without printing response data or silently retrying', async t => {
  let requests = 0;
  const origin = await localServer(t, (_request, response) => {
    requests += 1;
    reply(response, 429, { error: 'person@example.test', code: 'verification_credits_exhausted' },
      { 'Retry-After': '60' });
  });
  const client = new InboxIt({ apiKey: 'fixture-key', workspaceId: 'workspace', origin });
  await assert.rejects(client.verifyEmail('person@example.test', { idempotencyKey: 'one' }), error =>
    error instanceof InboxItError && error.status === 429
    && error.code === 'verification_credits_exhausted' && error.retryAfter === '60'
    && !error.message.includes('person@example.test'));
  assert.equal(requests, 1);
});

test('credential-bearing requests never follow redirects', async t => {
  let followed = false;
  const target = await localServer(t, (_request, response) => {
    followed = true;
    reply(response, 200, {});
  });
  const origin = await localServer(t, (_request, response) => {
    reply(response, 307, {}, { Location: target });
  });
  const agent = new InboxItAgent({ agentToken: 'fixture-agent', origin });
  await assert.rejects(agent.listInboxes(), { status: 307, code: 'redirect' });
  assert.equal(followed, false);
  assert.throws(() => new InboxItAgent({ agentToken: 'fixture-agent', origin: 'http://example.test' }), TypeError);
});

test('timeouts and explicit cancellation reject with distinct errors', async t => {
  const origin = await localServer(t, () => {});
  const agent = new InboxItAgent({ agentToken: 'fixture-agent', origin, timeoutMs: 50 });
  await assert.rejects(agent.listInboxes(), { code: 'timeout' });
  await assert.rejects(agent.listInboxes({ signal: AbortSignal.abort() }), { code: 'aborted' });
});

test('deleteTestInbox sends DELETE with auth and workspace headers and resolves body', async t => {
  const received = [];
  const origin = await localServer(t, async (request, response) => {
    received.push({
      method: request.method,
      url: request.url,
      token: request.headers.authorization,
      workspace: request.headers['x-workspace-id'],
    });
    reply(response, 200, { id: 'box', deleted: true });
  });
  const client = new InboxIt({ apiKey: 'fixture-key', workspaceId: 'workspace', origin });
  const result = await client.deleteTestInbox('box');
  assert.deepEqual(received, [
    { method: 'DELETE', url: '/api/v2/testing/inboxes/box', token: 'Bearer fixture-key', workspace: 'workspace' },
  ]);
  assert.deepEqual(result, { id: 'box', deleted: true });
});
