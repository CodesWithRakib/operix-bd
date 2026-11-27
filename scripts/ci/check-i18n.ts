import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

type NestedJson = string | { [key: string]: NestedJson };

function flattenMessages(obj: NestedJson, prefix = ''): Map<string, string> {
  const result = new Map<string, string>();
  if (typeof obj === 'string') {
    result.set(prefix, obj);
    return result;
  }
  for (const [key, value] of Object.entries(obj)) {
    const nextKey = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') {
      result.set(nextKey, value);
    } else if (value && typeof value === 'object') {
      for (const [subK, subV] of flattenMessages(value, nextKey)) {
        result.set(subK, subV);
      }
    }
  }
  return result;
}

function extractPlaceholders(value: string): string[] {
  const matches = value.match(/\{[a-zA-Z0-9_]+\}/g) ?? [];
  return Array.from(new Set(matches)).sort();
}

export function verifyI18nParity(repoRoot = DEFAULT_REPO_ROOT): {
  enCount: number;
  bnCount: number;
  missingInBn: string[];
  missingInEn: string[];
  emptyKeys: string[];
  placeholderMismatches: Array<{ key: string; en: string[]; bn: string[] }>;
} {
  const enPath = resolve(repoRoot, 'apps/web/src/messages/en.json');
  const bnPath = resolve(repoRoot, 'apps/web/src/messages/bn.json');

  const enJson = JSON.parse(readFileSync(enPath, 'utf8')) as NestedJson;
  const bnJson = JSON.parse(readFileSync(bnPath, 'utf8')) as NestedJson;

  const enMap = flattenMessages(enJson);
  const bnMap = flattenMessages(bnJson);

  const missingInBn = [...enMap.keys()].filter((k) => !bnMap.has(k));
  const missingInEn = [...bnMap.keys()].filter((k) => !enMap.has(k));
  const emptyKeys: string[] = [];
  const placeholderMismatches: Array<{ key: string; en: string[]; bn: string[] }> = [];

  for (const [key, enVal] of enMap) {
    if (enVal.trim().length === 0) {
      emptyKeys.push(`en:${key}`);
    }
    const bnVal = bnMap.get(key);
    if (bnVal !== undefined) {
      if (bnVal.trim().length === 0) {
        emptyKeys.push(`bn:${key}`);
      }
      const enVars = extractPlaceholders(enVal);
      const bnVars = extractPlaceholders(bnVal);
      if (enVars.join(',') !== bnVars.join(',')) {
        placeholderMismatches.push({ key, en: enVars, bn: bnVars });
      }
    }
  }

  return {
    enCount: enMap.size,
    bnCount: bnMap.size,
    missingInBn,
    missingInEn,
    emptyKeys,
    placeholderMismatches,
  };
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  process.argv[1].replace(/\\/g, '/').endsWith('/scripts/ci/check-i18n.ts');

if (isEntrypoint) {
  const report = verifyI18nParity();
  if (
    report.missingInBn.length > 0 ||
    report.missingInEn.length > 0 ||
    report.emptyKeys.length > 0 ||
    report.placeholderMismatches.length > 0
  ) {
    console.error('i18n parity check FAILED:', JSON.stringify(report, null, 2));
    process.exit(1);
  }
  console.log(
    `i18n parity check PASSED cleanly: ${report.enCount} EN keys === ${report.bnCount} BN keys (0 missing, 0 empty, 0 placeholder mismatches).`,
  );
}
