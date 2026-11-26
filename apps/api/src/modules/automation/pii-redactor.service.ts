import { Injectable } from '@nestjs/common';
import { redactBangladeshPii } from '@operix/contracts';

@Injectable()
export class PiiRedactorService {
  redactText(text: string): { redactedText: string; redactionCount: number } {
    return redactBangladeshPii(text);
  }

  redactMessages(
    items: ReadonlyArray<{ senderType: string; text: string | null }>,
  ): { lines: string[]; totalRedactions: number } {
    let totalRedactions = 0;
    const lines: string[] = [];

    for (const item of items) {
      const raw = (item.text ?? '').trim();
      if (!raw) continue;
      const { redactedText, redactionCount } = redactBangladeshPii(raw);
      totalRedactions += redactionCount;
      lines.push(`[${item.senderType}]: ${redactedText}`);
    }

    return { lines, totalRedactions };
  }
}
