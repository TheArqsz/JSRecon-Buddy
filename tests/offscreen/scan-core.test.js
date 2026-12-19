import { describe, test, expect, jest } from '@jest/globals';
import { performScan } from '../../src/offscreen/scan-core.js';
import { secretRules } from '../../src/utils/rules.js';

// Assembled from parts so the repository contains no literal key.
const KEY = 'AKIA' + 'IOSFODNN7EXAMPLE';
const ESCAPED = 'AKIA' + 'IOSFODNN7EXAMPL\\x45';
const awsRule = secretRules.find(rule => rule.id === 'aws-access-token');

describe('performScan (passive, escape-aware)', () => {
  test('finds an escaped key and maps its span back to the original text', async () => {
    const content = `const a = 1;\nconst k = "${ESCAPED}";`;

    const findings = await performScan([{ source: 'app.js', content, isTooLarge: false }], [awsRule]);

    expect(findings).toHaveLength(1);
    const finding = findings[0];
    expect(finding.secret).toBe(KEY);
    expect(finding.line).toBe(2);
    expect(finding.column).toBe(12);
    expect(finding.start).toBe(content.indexOf(ESCAPED));
    expect(finding.length).toBe(ESCAPED.length);
    expect(content.slice(finding.start, finding.start + finding.length)).toBe(ESCAPED);
  });

  test('omits start and length when the original text equals the secret', async () => {
    const content = `const k = "${KEY}";`;

    const [finding] = await performScan([{ source: 'app.js', content, isTooLarge: false }], [awsRule]);

    expect(finding.secret).toBe(KEY);
    expect(finding).not.toHaveProperty('start');
    expect(finding).not.toHaveProperty('length');
  });

  test('finds a key inside escaped quotes of a .NET-style JSON string', async () => {
    const content = `var cfg = "{\\x22key\\x22:\\x22${KEY}\\x22}";`;

    const [finding] = await performScan([{ source: 'app.js', content, isTooLarge: false }], [awsRule]);

    expect(finding.secret).toBe(KEY);
    expect(finding.start).toBeUndefined();
    expect(content.slice(content.indexOf(KEY), content.indexOf(KEY) + KEY.length)).toBe(KEY);
    expect(finding.column).toBe(content.indexOf(KEY) + 1);
  });
});

describe('performScan (per-rule match cap)', () => {
  const tokenRule = { id: 'token', description: 'token', regex: /TOK\d{4}/g, group: 0 };
  const tokens = (count) => Array.from({ length: count }, (_, i) => `TOK${String(i).padStart(4, '0')}`).join(' ');

  test('keeps 1000 matches of one rule without a warning', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const findings = await performScan([{ source: 'app.js', content: tokens(1000), isTooLarge: false }], [tokenRule]);

      expect(findings).toHaveLength(1000);
      expect(warn.mock.calls.filter(([message]) => String(message).includes('exceeds max matches'))).toHaveLength(0);
    } finally {
      warn.mockRestore();
    }
  });

  test('stops at 1000 matches of one rule and warns once', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const findings = await performScan([{ source: 'app.js', content: tokens(1001), isTooLarge: false }], [tokenRule]);

      expect(findings).toHaveLength(1000);
      const capWarnings = warn.mock.calls.filter(([message]) => String(message).includes('exceeds max matches'));
      expect(capWarnings).toHaveLength(1);
    } finally {
      warn.mockRestore();
    }
  });
});
