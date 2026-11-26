import type { AiProviderCode, AiTaskType } from '@operix/contracts';

export type AiHttpFetch = (
  url: string,
  init: RequestInit,
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

export interface AiGenerationInput {
  taskType: AiTaskType;
  model: string;
  systemInstruction: string;
  sanitizedPrompt: string;
  apiKey: string;
}

export interface AiGenerationOutput {
  provider: AiProviderCode;
  model: string;
  text: string;
  promptVersion: string;
}

export interface AiProviderAdapter {
  readonly code: AiProviderCode;
  generate(input: AiGenerationInput, fetcher: AiHttpFetch): Promise<AiGenerationOutput>;
}
