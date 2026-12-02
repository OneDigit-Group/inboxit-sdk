import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { InboxIt } from '@onedigitsa/inboxit-sdk';
import { env } from '../env.mjs';

test('the emailed reset link changes the test user password', async ({ page, request }) => {
  test.setTimeout(120_000);
  const app = new URL(env('TEST_APP_ORIGIN'));
  const api = new InboxIt({
    apiKey: env('INBOXIT_API_KEY'),
    workspaceId: env('INBOXIT_WORKSPACE_ID'),
    origin: process.env.INBOXIT_API_ORIGIN,
    timeoutMs: 8_000,
  });
  const inbox = await api.createTestInbox({ name: 'Playwright password reset', ttlSeconds: 3600 }, {
    idempotencyKey: randomUUID(),
  });
  const originalPassword = `Original-${randomUUID()}`;
  const newPassword = `New-${randomUUID()}`;
  let failure;
  try {
    await expect.poll(async () => {
      const { inboxes } = await api.listTestInboxes();
      return inboxes.find(({ id }) => id === inbox.id)?.status;
    }, { timeout: 25_000 }).toBe('active');

    // Replace this step with your test app's controlled user-seeding mechanism.
    const seeded = await request.post(new URL('/__test/users', app).href, {
      headers: { Authorization: `Bearer ${env('RESET_FIXTURE_TOKEN')}` },
      data: { email: inbox.address, password: originalPassword },
      maxRedirects: 0,
    });
    expect(seeded.status(), 'test user creation').toBe(201);

    await page.goto(new URL('/forgot-password', app).href);
    await page.getByLabel('Email', { exact: true }).fill(inbox.address);
    const run = await api.startEmailWait(inbox.id, {
      subject: 'Reset your password',
      timeoutSeconds: 60,
    });
    await page.getByRole('button', { name: 'Send reset email', exact: true }).click();
    await expect(page.getByText('Check your email', { exact: true })).toBeVisible();

    let outcome;
    await expect.poll(async () => {
      outcome = await api.getEmailWait(run.id);
      return outcome.status;
    }, { timeout: 65_000 }).not.toBe('waiting');
    expect(outcome?.status, 'matching password reset email').toBe('matched');
    const links = outcome.extraction.links.flatMap(value => {
      try {
        const url = new URL(value);
        const token = url.searchParams.get('token');
        return url.origin === app.origin && url.pathname === '/reset-password'
          && token && /^[A-Za-z0-9_-]+$/.test(token) ? [url.href] : [];
      } catch {
        return [];
      }
    });
    const uniqueLinks = [...new Set(links)];
    expect(uniqueLinks.length, 'one matching reset URL on the test app').toBe(1);
    await page.goto(uniqueLinks[0]);
    await page.getByLabel('New password', { exact: true }).fill(newPassword);
    await page.getByRole('button', { name: 'Reset password', exact: true }).click();
    await expect(page.getByText('Password updated', { exact: true })).toBeVisible();

    await page.goto(new URL('/sign-in', app).href);
    await page.getByLabel('Email', { exact: true }).fill(inbox.address);
    await page.getByLabel('Password', { exact: true }).fill(newPassword);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByText('Signed in', { exact: true })).toBeVisible();
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    try {
      await api.deleteTestInbox(inbox.id);
    } catch (cleanupError) {
      if (!failure) throw cleanupError;
      console.warn('The temporary inbox could not be deleted. Its TTL will still expire.');
    }
  }
});
