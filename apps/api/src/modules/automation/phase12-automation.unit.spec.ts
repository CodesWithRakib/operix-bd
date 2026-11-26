import { describe, expect, it } from 'vitest';
import { GeminiAiAdapter } from '../../integrations/ai/gemini.adapter.js';
import { OpenAiAdapter } from '../../integrations/ai/openai.adapter.js';
import { PiiRedactorService } from './pii-redactor.service.js';

describe('Phase 12 PiiRedactor & AI Adapter Unit Tests (TEST-092)', () => {
  it('masks multiple BD phone formats, emails, and Dhaka street addresses across conversation lines', () => {
    const redactor = new PiiRedactorService();
    const { lines, totalRedactions } = redactor.redactMessages([
      {
        senderType: 'CUSTOMER',
        text: 'Amar number +8801712345678, alternate 01912-345678, mail karim@shopbd.com.',
      },
      {
        senderType: 'CUSTOMER',
        text: 'Deliver to House 14, Road 6, Dhanmondi Dhaka.',
      },
    ]);

    const joined = lines.join(' ');
    expect(joined).not.toContain('01712345678');
    expect(joined).not.toContain('01912-345678');
    expect(joined).not.toContain('karim@shopbd.com');
    expect(joined).not.toContain('Dhanmondi Dhaka');
    expect(joined).toContain('[PHONE_REDACTED]');
    expect(joined).toContain('[EMAIL_REDACTED]');
    expect(joined).toContain('[ADDRESS_REDACTED]');
    expect(totalRedactions).toBeGreaterThanOrEqual(4);
  });

  it('calls Gemini v1 interactions API with gemini-4-hydrogen & store=false and parses outputs cleanly', async () => {
    const gemini = new GeminiAiAdapter();
    let capturedUrl = '';
    let capturedBody: Record<string, unknown> = {};
    let capturedApiKeyHeader = '';

    const out = await gemini.generate(
      {
        taskType: 'SUGGEST_REPLY',
        model: 'gemini-4-hydrogen',
        systemInstruction: 'Stay concise.',
        sanitizedPrompt: 'Inside Dhaka charge koto?',
        apiKey: 'gm-test-key',
      },
      async (url, init) => {
        capturedUrl = url;
        capturedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        capturedApiKeyHeader = (init.headers as Record<string, string>)['x-goog-api-key'] ?? '';
        return {
          ok: true,
          status: 200,
          json: async () => ({
            output_text: 'ঢাকা মেট্রোতে ডেলিভারি চার্জ ৬০ টাকা।',
          }),
          text: async () => '',
        };
      },
    );

    expect(capturedUrl).toBe('https://generativelanguage.googleapis.com/v1/interactions');
    expect(capturedApiKeyHeader).toBe('gm-test-key');
    expect(capturedBody.model).toBe('gemini-4-hydrogen');
    expect(capturedBody.store).toBe(false);
    expect(out.provider).toBe('GEMINI');
    expect(out.text).toContain('৬০ টাকা');

    const openai = new OpenAiAdapter();
    const oaiOut = await openai.generate(
      {
        taskType: 'SUMMARY',
        model: 'gpt-4o-mini',
        systemInstruction: 'Summarize.',
        sanitizedPrompt: 'Buyer asked delivery time.',
        apiKey: 'oai-test-key',
      },
      async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: 'Buyer asks about delivery timeline.' } }],
        }),
        text: async () => '',
      }),
    );
    expect(oaiOut.provider).toBe('OPENAI');
    expect(oaiOut.text).toContain('delivery timeline');
  });
});
