import { InboxIt } from '@onedigitsa/inboxit-sdk';
import { env } from './env.mjs';

const inboxit = new InboxIt({
  apiKey: env('INBOXIT_API_KEY'),
  workspaceId: env('INBOXIT_WORKSPACE_ID'),
  origin: process.env.INBOXIT_API_ORIGIN,
});

const result = await inboxit.verifyEmail(env('INBOXIT_VERIFY_ADDRESS'), {
  idempotencyKey: env('INBOXIT_VERIFICATION_REQUEST_ID'),
});
const balance = await inboxit.getVerificationUsage();
const explanations = {
  verified: 'An active InboxIt inbox visible to this key was confirmed.',
  domain_configured: 'The domain has mail routing. The individual external mailbox is unconfirmed.',
  invalid: 'The address failed a syntax or mail-domain check.',
  unknown: 'InboxIt could not determine the mail-domain status.',
};
console.log(JSON.stringify({
  status: result.status,
  reason: result.reason,
  explanation: explanations[result.status],
  creditsCharged: result.credits_charged,
  creditsRemaining: balance.remaining,
  resetsAt: balance.resets_at,
}));
