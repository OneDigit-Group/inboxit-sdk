import assert from 'node:assert/strict';
import { InboxItAgent, InboxItError } from '@onedigitsa/inboxit-sdk';
import { env } from './env.mjs';

const agent = new InboxItAgent({
  agentToken: env('INBOXIT_AGENT_TOKEN'),
  origin: process.env.INBOXIT_AGENT_ORIGIN,
});
const inboxId = env('INBOXIT_AGENT_INBOX_ID');
const expectedSubject = env('INBOXIT_EXPECTED_SUBJECT');

const { inboxes } = await agent.listInboxes();
const inbox = inboxes.find(({ id }) => id === inboxId);
assert.ok(inbox, 'Grant the agent access to this application inbox.');
assert.ok(inbox.role === 'reader' && inbox.capabilities.includes('read')
  && !inbox.capabilities.includes('send') && !inbox.capabilities.includes('reply'),
'Use the Reader role for this example.');

const { messages } = await agent.listMessages(inboxId, { limit: 20 });
const match = messages.find(({ subject }) => subject === expectedSubject);
assert.ok(match, 'Send the test email to the assigned inbox and wait for it to arrive.');
const message = await agent.getMessage(inboxId, match.id);
assert.ok(message.id === match.id && message.subject === expectedSubject, 'Unexpected message returned.');
console.log('Read the expected test message with a Reader grant.');

const otherInboxId = process.env.INBOXIT_UNASSIGNED_INBOX_ID;
if (otherInboxId) {
  assert.ok(!inboxes.some(({ id }) => id === otherInboxId), 'Choose a known, unassigned inbox.');
  await assert.rejects(
    agent.listMessages(otherInboxId),
    error => error instanceof InboxItError && [403, 404].includes(error.status),
  );
  console.log('The unassigned inbox denied access.');
}
