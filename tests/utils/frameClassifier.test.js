import { describe, test, expect } from '@jest/globals';
import { classifyFrames, isCollectable } from '../../src/utils/frameClassifier.js';

const TOP = 'https://app.example.com/index.html';
const top = { frameId: 0, parentFrameId: -1, url: TOP };
const frame = (frameId, parentFrameId, url) => ({ frameId, parentFrameId, url });

describe('classifyFrames', () => {
  test.each([
    ['same-site subdomain frame is collected',
      [top, frame(1, 0, 'https://cdn.example.com/widget.html')], [1], [], []],
    ['third-party frame is listed as other',
      [top, frame(1, 0, 'https://ads.other.net/')], [], [], ['https://ads.other.net/']],
    ['private frame from a public page is listed as private',
      [top, frame(1, 0, 'http://127.0.0.1:8080/')], [], ['http://127.0.0.1:8080/'], []],
    ['cloud metadata frame is listed as private',
      [top, frame(1, 0, 'http://169.254.169.254/latest/')], [], ['http://169.254.169.254/latest/'], []],
    ['chrome-extension frame is ignored',
      [top, frame(1, 0, 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/src/x.html')], [], [], []],
    ['about:blank child of the top page is collected',
      [top, frame(1, 0, 'about:blank')], [1], [], []],
    ['about:blank child of a third-party frame is not listed',
      [top, frame(1, 0, 'https://ads.other.net/'), frame(2, 1, 'about:blank')], [], [], ['https://ads.other.net/']],
    ['nested about:srcdoc chain under a third-party frame adds nothing',
      [top, frame(1, 0, 'https://ads.other.net/'), frame(2, 1, 'about:srcdoc'), frame(3, 2, 'blob:https://ads.other.net/x')],
      [], [], ['https://ads.other.net/']],
    ['same-site frame inside a third-party frame is judged by its own URL',
      [top, frame(1, 0, 'https://ads.other.net/'), frame(2, 1, 'https://app.example.com/inner')], [2], [], ['https://ads.other.net/']],
    ['child listed before its parent is resolved',
      [top, frame(2, 1, 'about:blank'), frame(1, 0, 'https://app.example.com/frame')], [2, 1], [], []],
    ['child of a missing parent is not collected',
      [top, frame(1, 9, 'about:blank')], [], [], []],
    ['data: frame inherits its parent',
      [top, frame(1, 0, 'data:text/html,hi')], [1], [], []],
    ['same IPv4 host is collected',
      [{ frameId: 0, parentFrameId: -1, url: 'http://10.0.0.5/' }, frame(1, 0, 'http://10.0.0.5:8080/x')], [1], [], []],
    ['different IPv4 host is listed as other',
      [{ frameId: 0, parentFrameId: -1, url: 'http://10.0.0.5/' }, frame(1, 0, 'http://10.0.0.6/')], [], [], ['http://10.0.0.6/']],
    ['private top with a different private host is listed as other',
      [{ frameId: 0, parentFrameId: -1, url: 'http://localhost:8000/' }, frame(1, 0, 'http://127.0.0.1/')],
      [], [], ['http://127.0.0.1/']],
    ['shared second-level suffix uses the registrable domain',
      [{ frameId: 0, parentFrameId: -1, url: 'https://shop.example.co.uk/' }, frame(1, 0, 'https://www.example.co.uk/')],
      [1], [], []],
  ])('%s', (_name, frames, collectedIds, privateUrls, otherUrls) => {
    const result = classifyFrames(frames, frames[0].url);
    expect(result.collect.map(f => f.frameId)).toEqual(collectedIds);
    expect(result.privateFrameUrls).toEqual(privateUrls);
    expect(result.otherFrameUrls).toEqual(otherUrls);
  });

  test('the top frame is never returned', () => {
    const result = classifyFrames([top], TOP);
    expect(result).toEqual({ collect: [], privateFrameUrls: [], otherFrameUrls: [] });
  });

  test('collects at most 20 frames', () => {
    const frames = [top];
    for (let id = 1; id <= 25; id++) frames.push(frame(id, 0, `https://app.example.com/f${id}`));
    const result = classifyFrames(frames, TOP);
    expect(result.collect).toHaveLength(20);
    expect(result.collect[0]).toEqual({ frameId: 1, parentFrameId: 0, url: 'https://app.example.com/f1' });
  });

  test('repeated other URLs are listed once', () => {
    const frames = [top, frame(1, 0, 'https://ads.other.net/'), frame(2, 0, 'https://ads.other.net/')];
    expect(classifyFrames(frames, TOP).otherFrameUrls).toEqual(['https://ads.other.net/']);
  });
});

describe('isCollectable', () => {
  const frames = [top, frame(1, 0, 'https://app.example.com/frame'), frame(2, 1, 'about:blank')];

  test('a same-site href keeps the frame collectable', () => {
    expect(isCollectable({ frameId: 1, parentFrameId: 0, url: 'https://app.example.com/other' }, frames, TOP)).toBe(true);
  });

  test('a frame that navigated to a third-party site is dropped', () => {
    expect(isCollectable({ frameId: 1, parentFrameId: 0, url: 'https://evil.net/' }, frames, TOP)).toBe(false);
  });

  test('a frame that navigated to a private address from a public page is dropped', () => {
    expect(isCollectable({ frameId: 1, parentFrameId: 0, url: 'http://192.168.1.1/' }, frames, TOP)).toBe(false);
  });

  test('a nested about:blank keeps the parent chain', () => {
    expect(isCollectable({ frameId: 2, parentFrameId: 1, url: 'about:blank' }, frames, TOP)).toBe(true);
  });
});
