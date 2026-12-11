import { getDomainInfo } from './overlayUtils.js';
import { isBlockedHttpUrl } from './urlPolicy.js';

const MAX_COLLECTED_FRAMES = 20;
const INHERITING_PREFIXES = ['about:', 'data:', 'blob:'];

function siteOf(hostname) {
  return getDomainInfo(hostname).baseDomain ?? hostname;
}

/** 'private', 'collect' or 'other' for an http(s) URL; null for any other scheme. */
function judgeHttpUrl(url, topUrl) {
  let target;
  try {
    target = new URL(url);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(target.protocol)) return null;
  if (isBlockedHttpUrl(url, topUrl)) return 'private';
  let top;
  try {
    top = new URL(topUrl);
  } catch {
    return 'other';
  }
  return siteOf(target.hostname) === siteOf(top.hostname) ? 'collect' : 'other';
}

function verdictOf(frame, frames, topUrl, depth = 0) {
  if (frame.frameId === 0) return 'collect';
  if (depth > 50) return 'none';
  const judged = judgeHttpUrl(frame.url, topUrl);
  if (judged !== null) return judged;
  if (!INHERITING_PREFIXES.some(prefix => frame.url?.startsWith(prefix))) return 'none';
  const parent = frames.find(candidate => candidate.frameId === frame.parentFrameId);
  if (!parent) return 'none';
  return verdictOf(parent, frames, topUrl, depth + 1) === 'collect' ? 'collect' : 'none';
}

/** Whether a frame (its url may be a fresh href) may be read for the top page at `topUrl`. */
export function isCollectable(frame, frames, topUrl) {
  return verdictOf(frame, frames, topUrl) === 'collect';
}

/** Splits webNavigation.getAllFrames output into frames to read, private URLs and other-site URLs. */
export function classifyFrames(frames, topUrl) {
  const collect = [];
  const privateFrameUrls = new Set();
  const otherFrameUrls = new Set();

  for (const frame of frames) {
    if (frame.frameId === 0) continue;
    const verdict = verdictOf(frame, frames, topUrl);
    if (verdict === 'collect') {
      if (collect.length < MAX_COLLECTED_FRAMES) collect.push(frame);
    } else if (verdict === 'private') {
      privateFrameUrls.add(frame.url);
    } else if (verdict === 'other') {
      otherFrameUrls.add(frame.url);
    }
  }

  return {
    collect,
    privateFrameUrls: [...privateFrameUrls],
    otherFrameUrls: [...otherFrameUrls],
  };
}
