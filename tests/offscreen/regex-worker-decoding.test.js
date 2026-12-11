import { describe, test, expect, jest } from '@jest/globals';
import { secretRules } from '../../src/utils/rules.js';

const self = {
  postMessage: jest.fn(),
  onmessage: null,
};
global.self = self;

await import('../../src/offscreen/regex-worker.js');

// Assembled from parts so the repository contains no literal key.
const KEY = 'AKIA' + 'IOSFODNN7EXAMPLE';
const ESCAPED = 'AKIA' + 'IOSFODNN7EXAMPL\\x45';

describe('Firefox Scan Worker (escape-aware)', () => {
  test('finds an escaped key and maps its span back to the original text', async () => {
    const awsRule = secretRules.find(rule => rule.id === 'aws-access-token');
    const content = `const k = "${ESCAPED}";`;

    await self.onmessage({
      data: {
        allContentSources: [{ source: 'app.js', content, isTooLarge: false }],
        serializableRules: [{
          id: awsRule.id,
          description: awsRule.description,
          regex: { source: awsRule.regex.source, flags: awsRule.regex.flags },
          group: 0,
          entropy: awsRule.entropy,
        }],
      },
    });

    const response = self.postMessage.mock.calls.at(-1)[0];
    expect(response.status).toBe('success');
    expect(response.data).toHaveLength(1);
    const finding = response.data[0];
    expect(finding.secret).toBe(KEY);
    expect(finding.start).toBe(content.indexOf(ESCAPED));
    expect(finding.length).toBe(ESCAPED.length);
    expect(content.slice(finding.start, finding.start + finding.length)).toBe(ESCAPED);
  });
});
