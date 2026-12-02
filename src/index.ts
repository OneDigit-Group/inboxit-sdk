import { idempotencyKey, routeId, transport } from './transport.js';
import type { ClientOptions, RequestOptions } from './transport.js';

export { InboxItError } from './transport.js';
export type { RequestOptions, ClientOptions } from './transport.js';

export interface WorkspaceOptions extends ClientOptions {
  apiKey: string;
  workspaceId: string;
}

export interface AgentOptions extends ClientOptions {
  agentToken: string;
}

export interface IdempotentRequest extends RequestOptions {
  idempotencyKey: string;
}

export interface TestInbox {
  id: string;
  name: string;
  address: string;
  status: 'pending' | 'active' | 'disabled';
  test_expires_at: string;
  created_at: string;
}

export interface StartEmailWait {
  subject?: string;
  sender?: string;
  timeoutSeconds?: number;
}

export type TestRun =
  | { id: string; status: 'waiting' | 'timed_out' | 'cancelled' }
  | {
      id: string;
      status: 'matched';
      matched_id: string;
      message: { id: string; from: string; subject: string; text: string };
      extraction: { codes: string[]; links: string[] };
    };

export interface VerificationCredits {
  limit: number | null;
  used: number;
  remaining: number | null;
  sending_used: number;
  verifications_used: number;
  shared_with_sends: boolean;
  resets_at: string;
}

export interface EmailVerification {
  email: string;
  status: 'verified' | 'domain_configured' | 'invalid' | 'unknown';
  reason: string;
  source: 'inboxit' | 'dns' | 'syntax';
  suppression: { suppressed: boolean; scope: string | null; reason: string | null } | null;
  credits_charged: 0 | 1;
  credits: VerificationCredits;
}

export interface AgentInbox {
  id: string;
  name: string;
  address: string;
  role: 'reader' | 'responder' | 'sender';
  capabilities: Array<'read' | 'reply' | 'send'>;
}

export interface MessageSummary {
  id: string;
  from: string;
  subject: string;
  date: string | null;
}

export interface Message extends MessageSummary {
  text: string;
  html: string;
}

export interface MessagePage {
  messages: MessageSummary[];
  next_before: string | null;
}

export interface MessagePageOptions extends RequestOptions {
  limit?: number;
  before?: string;
}

/** Workspace API. Keep the key in a server-side or CI secret store. */
export class InboxIt {
  #request: ReturnType<typeof transport>;

  constructor(options: WorkspaceOptions) {
    this.#request = transport(
      options.apiKey,
      options.origin ?? 'https://api.inboxit.wtf',
      options.timeoutMs,
      routeId(options.workspaceId, 'workspaceId'),
    );
  }

  listTestInboxes(options?: RequestOptions) {
    return this.#request<{ inboxes: TestInbox[] }>('/testing/inboxes', { signal: options?.signal });
  }

  createTestInbox(input: { name: string; ttlSeconds?: number }, options: IdempotentRequest) {
    return this.#request<TestInbox>('/testing/inboxes', {
      signal: options.signal, method: 'POST', idempotencyKey: idempotencyKey(options.idempotencyKey),
      body: { name: input.name, ttl_seconds: input.ttlSeconds },
    });
  }

  deleteTestInbox(inboxId: string, options?: RequestOptions) {
    return this.#request<{ id: string; deleted: boolean }>(
      `/testing/inboxes/${routeId(inboxId, 'inboxId')}`, { signal: options?.signal, method: 'DELETE' },
    );
  }

  startEmailWait(inboxId: string, input: StartEmailWait = {}, options?: RequestOptions) {
    return this.#request<{ id: string; status: 'waiting'; deadline: string }>(
      `/testing/inboxes/${routeId(inboxId, 'inboxId')}/wait`, {
        signal: options?.signal, method: 'POST',
        body: { sender: input.sender, subject: input.subject, timeout_seconds: input.timeoutSeconds },
      },
    );
  }

  getEmailWait(runId: string, options?: RequestOptions) {
    return this.#request<TestRun>(`/testing/runs/${routeId(runId, 'runId')}`, { signal: options?.signal });
  }

  cancelEmailWait(runId: string, options?: RequestOptions) {
    return this.#request<{ id: string; status: 'cancelled' }>(
      `/testing/runs/${routeId(runId, 'runId')}`, { signal: options?.signal, method: 'DELETE' },
    );
  }

  verifyEmail(email: string, options: IdempotentRequest) {
    return this.#request<EmailVerification>('/email-verifications', {
      signal: options.signal, method: 'POST', idempotencyKey: idempotencyKey(options.idempotencyKey), body: { email },
    });
  }

  getVerificationUsage(options?: RequestOptions) {
    return this.#request<VerificationCredits>('/email-verifications/usage', { signal: options?.signal });
  }
}

/** Read-only SDK surface for the per-agent runtime. The token selects its workspace. */
export class InboxItAgent {
  #request: ReturnType<typeof transport>;

  constructor(options: AgentOptions) {
    this.#request = transport(options.agentToken, options.origin ?? 'https://inboxit.wtf', options.timeoutMs);
  }

  listInboxes(options?: RequestOptions) {
    return this.#request<{ inboxes: AgentInbox[] }>('/agents/runtime/inboxes', { signal: options?.signal });
  }

  listMessages(inboxId: string, options: MessagePageOptions = {}) {
    const query = new URLSearchParams();
    if (options.limit !== undefined) query.set('limit', String(options.limit));
    if (options.before !== undefined) query.set('before', routeId(options.before, 'before'));
    const suffix = query.size ? `?${query}` : '';
    return this.#request<MessagePage>(
      `/agents/runtime/inboxes/${routeId(inboxId, 'inboxId')}/messages${suffix}`, { signal: options.signal },
    );
  }

  getMessage(inboxId: string, messageId: string, options?: RequestOptions) {
    return this.#request<Message>(
      `/agents/runtime/inboxes/${routeId(inboxId, 'inboxId')}/messages/${routeId(messageId, 'messageId')}`,
      { signal: options?.signal },
    );
  }
}
