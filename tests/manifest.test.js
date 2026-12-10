import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));

describe('manifest.json', () => {
  test('declares both background keys for the same file', () => {
    expect(manifest.background).toEqual({
      service_worker: 'src/background.js',
      scripts: ['src/background.js'],
      type: 'module',
    });
  });

  test('requests the offscreen permission', () => {
    expect(manifest.permissions).toContain('offscreen');
  });
});
