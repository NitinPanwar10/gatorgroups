import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrevoMailer } from '../src/lib/mailer.js';

describe('BrevoMailer', () => {
  afterEach(() => vi.unstubAllGlobals());

  it("calls Brevo's send-email API with the code, sender and recipient", async () => {
    const fetchMock = vi.fn(async () => new Response('{"messageId":"x"}', { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    await new BrevoMailer('test-key', { email: 'me@gmail.com', name: 'GatorGroups' }).sendCode(
      { email: 'albert@ufl.edu', name: 'Albert <script>' },
      '042917',
      'verify',
    );

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect((init.headers as Record<string, string>)['api-key']).toBe('test-key');
    const body = JSON.parse(init.body as string);
    expect(body.sender).toEqual({ email: 'me@gmail.com', name: 'GatorGroups' });
    expect(body.to).toEqual([{ email: 'albert@ufl.edu', name: 'Albert <script>' }]);
    expect(body.subject).toContain('042917');
    expect(body.textContent).toContain('042917');
    expect(body.htmlContent).toContain('042917');
    // The name is escaped in the HTML, so it can't inject markup.
    expect(body.htmlContent).toContain('Albert &lt;script&gt;');
    expect(body.htmlContent).not.toContain('<script>');
  });

  it('throws when Brevo rejects the request', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"message":"sender not verified"}', { status: 400 })));
    await expect(
      new BrevoMailer('k', { email: 'a@b.c', name: 'x' }).sendCode({ email: 't@ufl.edu', name: 'T' }, '123456', 'verify'),
    ).rejects.toThrow(/400.*sender not verified/);
  });

  it('words the email for password resets', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    await new BrevoMailer('k', { email: 'a@b.c', name: 'x' }).sendCode({ email: 't@ufl.edu', name: 'T' }, '654321', 'reset');
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.subject).toBe('654321 is your GatorGroups password reset code');
    expect(body.textContent).toContain("If you didn't ask to reset your password");
  });
});
