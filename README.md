# InboxIt SDK

The official server-side TypeScript client for [InboxIt](https://inboxit.wtf/). Run email tests in CI, read a dedicated agent inbox, or check an email address before using it in your application.

Product pages: [InboxIt DevOps](https://inboxit.wtf/devops/) for email testing and the email API, and [InboxIt Agents](https://inboxit.wtf/agents/) for agent inboxes.

Requires Node.js 22 or later. The SDK is ESM, ships TypeScript declarations, and has zero runtime dependencies.

```sh
npm install @inboxit/inboxit-sdk
```

## Choose a quickstart

Copy the example files and `examples/env.mjs` into a project with the package installed. To run them from this checkout, run `npm ci` and `npm run build` first. Use server-side environment variables for credentials. Run the examples on a test app and mailboxes you control.

### DevOps with Playwright

Use [the password-reset test](examples/playwright/devops-reset.spec.mjs) with a workspace key that has `inboxes:create`, `inboxes:read`, and `messages:read`. Allow workspace access for this Sandbox key so it can create and inspect temporary inboxes.

Set `INBOXIT_API_KEY`, `INBOXIT_WORKSPACE_ID` (the workspace UUID), `TEST_APP_ORIGIN`, and `RESET_FIXTURE_TOKEN`. Adapt the test's user-seeding step, page routes, labels, and reset link format to your app. The token for the test-user fixture should grant access only in your test environment. The reset fixture endpoint is an example integration point in your test app.

```sh
npm install -D @playwright/test
npx playwright install chromium
npx playwright test --config examples/playwright/playwright.config.mjs
```

The test creates a temporary inbox, waits until it is active, and starts an InboxIt wait before triggering the application. It reads the matching reset email, follows the same-origin reset link, and asserts the account can sign in with the new password. It deletes the Sandbox when the test exits. [InboxIt testing guide](https://docs.inboxit.wtf/resources/docs/testing/)

### Agents read-only inbox

In Agents, create an agent identity and assign the **Reader** role on one application inbox. Set `INBOXIT_AGENT_TOKEN`, `INBOXIT_AGENT_INBOX_ID`, and `INBOXIT_EXPECTED_SUBJECT`. Send a test email with that subject from a mailbox you control before running [the example](examples/agents-read.mjs).

```sh
node examples/agents-read.mjs
```

It lists the agent's assigned inboxes, checks the Reader grant, and fetches the expected message without printing its body. To exercise the denial path, also set `INBOXIT_UNASSIGNED_INBOX_ID` to another application inbox you own and have left unassigned to the agent. Remove the grant or revoke the token in Agents when the integration is finished.

### Email address verification

Set `INBOXIT_API_KEY` to a workspace key with `emails:verify`. Set `INBOXIT_WORKSPACE_ID`, `INBOXIT_VERIFY_ADDRESS` to an address you control, and `INBOXIT_VERIFICATION_REQUEST_ID` to a new request ID. Run [the example](examples/verify-email.mjs).

```sh
node examples/verify-email.mjs
```

It reports the result, its reason, the credit charged, and the remaining balance. A completed check costs one Dev credit, including an invalid result. The same address, key, and request ID can be retried without a second charge. Use a new request ID for a new check. Temporary DNS failures use zero credits.

`domain_configured` confirms mail routing for the domain. The individual external mailbox remains unconfirmed. `verified` is available for an active InboxIt inbox visible to a credential that also has `inboxes:read`. [Verification results and credits](https://docs.inboxit.wtf/resources/docs/verify-email/)

## API surface

| Client | Methods |
| --- | --- |
| `InboxIt` | `listTestInboxes`, `createTestInbox`, `deleteTestInbox`, `startEmailWait`, `getEmailWait`, `cancelEmailWait`, `verifyEmail`, `getVerificationUsage` |
| `InboxItAgent` | `listInboxes`, `listMessages`, `getMessage` |

`InboxIt` uses the workspace API at `https://api.inboxit.wtf`. The agent runtime is at `https://inboxit.wtf` and the agent token selects its workspace. Use an origin override only for a trusted endpoint, such as a loopback test server. Keep credentials out of frontend bundles, source control, and logs.

Each method accepts an `AbortSignal` through its options. Errors are `InboxItError` instances with `status`, `code`, and `retryAfter` when available. The SDK makes one request per call. For an uncertain outcome on a billable check, reuse the same idempotency key on a retry. Treat links, HTML, and other email content as untrusted input.

## Retry behavior

The SDK automatically retries failed requests under the following conditions:

- **Retryable status codes**: HTTP 429 (rate limited) and 5xx (server errors)
- **Retryable methods**: Safe methods (`GET`, `HEAD`) and any request that includes an `Idempotency-Key` header
- **Maximum attempts**: 4 total (1 initial + 3 retries)
- **Backoff strategy**: Exponential backoff with full jitter (base 200ms, max 5s)
- **Retry-After header**: When the server responds with a `Retry-After` header (seconds or HTTP-date), the SDK honors it, adding a small jitter (0–200ms)

Requests that are not safe to retry (e.g., `POST`, `DELETE` without an `Idempotency-Key`) fail immediately on 429 or 5xx. Network errors, timeouts, and cancellations are never retried.

The `InboxItError` class exposes `retryAfter` (the raw header value) so callers can implement their own scheduling if needed.

## Develop locally

```sh
npm ci
npm test
npm pack --dry-run
```

The release smoke test `npm run test:quickstarts` installs the packed SDK in a fresh project. It expects a loopback InboxIt API, a locally seeded Reader grant and unassigned inbox, a password-reset fixture app, and a deterministic DNS verification fixture. Set the example variables along with `INBOXIT_API_ORIGIN` and `INBOXIT_AGENT_ORIGIN` to run it against your test setup.