import { AI_PROVIDER_TIMEOUT_MS } from '@operix/config';
import type {
  AiGenerationInput,
  AiGenerationOutput,
  AiHttpFetch,
  AiProviderAdapter,
} from './ai-provider.interface.js';

interface OpenAiChatResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
}

export class OpenAiAdapter implements AiProviderAdapter {
  readonly code = 'OPENAI' as const;

  async generate(input: AiGenerationInput, fetcher: AiHttpFetch): Promise<AiGenerationOutput> {
    const model = input.model || 'gpt-4o-mini';
    const response = await fetcher('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${input.apiKey}`,
      },
      signal: AbortSignal.timeout(AI_PROVIDER_TIMEOUT_MS),
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: input.systemInstruction },
          { role: 'user', content: input.sanitizedPrompt },
        ],
        temperature: 0.3,
      }),
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(`OpenAI API returned HTTP ${response.status}: ${errBody.slice(0, 200)}`);
    }

    const payload = (await response.json()) as OpenAiChatResponse;
    const text = (payload.choices?.[0]?.message?.content ?? '').trim();
    if (!text) {
      throw new Error('OpenAI API returned empty completion');
    }

    return {
      provider: this.code,
      model,
      text,
      promptVersion: 'v1.0-openai-adr009',
    };
  }
}
