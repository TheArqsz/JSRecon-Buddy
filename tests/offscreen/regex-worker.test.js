import { describe, test, expect, jest } from '@jest/globals';

jest.unstable_mockModule('../../src/utils/coreUtils.js', () => ({
  shannonEntropy: jest.fn(str => (str.length > 5 ? 5 : 3)),
  getLineAndColumn: jest.fn(() => ({ line: 1, column: 1 })),
  matchAllWithTimeout: jest.fn((regex, content) => [...content.matchAll(regex)]),
  decodeWithOriginalMap: jest.fn(str => ({ text: str, toOriginalSpan: (start, length) => ({ start, length }) })),
}));

const self = {
  postMessage: jest.fn(),
  onmessage: null,
};
global.self = self;

await import('../../src/offscreen/regex-worker.js');

describe('Firefox Scan Worker', () => {

  beforeEach(() => {
    self.postMessage.mockClear();
  });

  test('should process a scan request and post a success message with findings', async () => {
    const event = {
      data: {
        allContentSources: [{
          source: 'app.js',
          content: 'const secret = "API_KEY_12345";',
          isTooLarge: false,
        }],
        serializableRules: [{
          id: 'api-key-rule',
          description: 'Finds API keys',
          regex: { source: 'API_KEY_\\d+', flags: 'g' },
          group: 0,
        }],
      },
    };

    await self.onmessage(event);

    expect(self.postMessage).toHaveBeenCalledTimes(1);
    const response = self.postMessage.mock.calls[0][0];
    expect(response.status).toBe('success');
    expect(response.data.length).toBe(1);
    expect(response.data[0].id).toBe('api-key-rule');
    expect(response.data[0].secret).toBe('API_KEY_12345');
  });

  test('should post an error message if an exception occurs during scanning', async () => {
    const event = {
      data: {
        allContentSources: [],
        serializableRules: 'this is not an array',
      },
    };

    await self.onmessage(event);

    expect(self.postMessage).toHaveBeenCalledTimes(1);
    const response = self.postMessage.mock.calls[0][0];
    expect(response.status).toBe('error');
    expect(response.message).toContain('is not a function');
  });

  test('should correctly handle requests with no findings', async () => {
    const event = {
      data: {
        allContentSources: [{
          source: 'app.js',
          content: 'no secrets here',
          isTooLarge: false,
        }],
        serializableRules: [{
          id: 'api-key-rule',
          regex: { source: 'API_KEY_\\d+', flags: 'g' },
        }],
      },
    };

    await self.onmessage(event);

    const response = self.postMessage.mock.calls[0][0];
    expect(response.status).toBe('success');
    expect(response.data.length).toBe(0);
  });

  test('should skip a finding if its entropy is below the rule threshold', async () => {
    const event = {
      data: {
        allContentSources: [{
          source: 'config.js',
          content: 'const key = "abc";',
          isTooLarge: false,
        }],
        serializableRules: [{
          id: 'low-entropy-rule',
          description: 'A rule that requires high entropy',
          regex: { source: '"(abc)"', flags: 'g' },
          group: 1,
          entropy: 4,
        }],
      },
    };

    await self.onmessage(event);

    expect(self.postMessage).toHaveBeenCalledTimes(1);
    const response = self.postMessage.mock.calls[0][0];

    expect(response.status).toBe('success');
    expect(response.data.length).toBe(0);
  });

  test('should skip content sources that are empty or marked as too large', async () => {
    const event = {
      data: {
        allContentSources: [
          {
            source: 'empty.js',
            content: null,
            isTooLarge: false,
          },
          {
            source: 'large-file.js',
            content: 'some content',
            isTooLarge: true,
          },
          {
            source: 'good-file.js',
            content: 'const key = "API_KEY_98765";',
            isTooLarge: false,
          }
        ],
        serializableRules: [{
          id: 'api-key-rule',
          regex: { source: 'API_KEY_\\d+', flags: 'g' },
          group: 0,
        }],
      },
    };

    await self.onmessage(event);

    expect(self.postMessage).toHaveBeenCalledTimes(1);
    const response = self.postMessage.mock.calls[0][0];

    expect(response.status).toBe('success');
    expect(response.data.length).toBe(1);
    expect(response.data[0].secret).toBe('API_KEY_98765');
  });
});

describe('Firefox Scan Worker (match cap and rule isolation)', () => {
  beforeEach(() => {
    self.postMessage.mockClear();
  });

  test('caps the findings of one rule at the scan-core limit', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await self.onmessage({
        data: {
          allContentSources: [{ source: 'big.js', content: 'x'.repeat(1500), isTooLarge: false }],
          serializableRules: [{ id: 'x-rule', regex: { source: 'x', flags: 'g' }, group: 0 }],
        },
      });
    } finally {
      warn.mockRestore();
    }

    const response = self.postMessage.mock.calls.at(-1)[0];
    expect(response.status).toBe('success');
    expect(response.data).toHaveLength(1001);
  });

  test('a rule that throws does not stop later rules from reporting', async () => {
    const { matchAllWithTimeout } = await import('../../src/utils/coreUtils.js');
    matchAllWithTimeout.mockImplementationOnce(() => { throw new Error('boom'); });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await self.onmessage({
        data: {
          allContentSources: [{ source: 'app.js', content: 'const k = "API_KEY_555";', isTooLarge: false }],
          serializableRules: [
            { id: 'broken-rule', regex: { source: 'broken', flags: 'g' }, group: 0 },
            { id: 'api-key-rule', regex: { source: 'API_KEY_\\d+', flags: 'g' }, group: 0 },
          ],
        },
      });
    } finally {
      warn.mockRestore();
    }

    const response = self.postMessage.mock.calls.at(-1)[0];
    expect(response.status).toBe('success');
    expect(response.data.map(finding => finding.id)).toEqual(['api-key-rule']);
  });
});
