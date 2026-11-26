import { AI_PROVIDER_TIMEOUT_MS } from '@operix/config';
import type {
  AiGenerationInput,
  AiGenerationOutput,
  AiHttpFetch,
  AiProviderAdapter,
} from './ai-provider.interface.js';

interface GeminiInteractionOutputBlock {
  type?: string;
  text?: string;
}

interface GeminiInteractionResponse {
  id?: string;
  output_text?: string;
  outputs?: GeminiInteractionOutputBlock[];
}

/**
 * Gemini API v1 Interactions adapter (`gemini-4-hydrogen`, store=false for strict PII zero-retention).
 */
export class GeminiAiAdapter implements AiProviderAdapter {
  readonly code = 'GEMINI' as const;

  async generate(input: AiGenerationInput, fetcher: AiHttpFetch): Promise<AiGenerationOutput> {
    const model = input.model || 'gemini-4-hydrogen';
    const response = await fetcher('https://generativelanguage.googleapis.com/v1/interactions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': input.apiKey,
      },
      signal: AbortSignal.timeout(AI_PROVIDER_TIMEOUT_MS),
      body: JSON.stringify({
        model,
        system_instruction: input.systemInstruction,
        input: input.sanitizedPrompt,
        store: false,
      }),
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(`Gemini API returned HTTP ${response.status}: ${errBody.slice(0, 200)}`);
    }

    const payload = (await response.json()) as GeminiInteractionResponse;
    const textFromOutputs = Array.isArray(payload.outputs)
      ? payload.outputs
          .map((o) => o.text)
          .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          .join('\n')
      : '';
    const text = (payload.output_text ?? textFromOutputs).trim();
    if (!text) {
      throw new Error('Gemini API returned empty interaction output');
    }

    return {
      provider: this.code,
      model,
      text,
      promptVersion: 'v1.0-interactions-adr009',
    };
  }
}
