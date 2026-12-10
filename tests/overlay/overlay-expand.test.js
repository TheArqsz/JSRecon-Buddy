import { describe, test, expect } from '@jest/globals';
import { loadOverlay, occ } from '../helpers/overlayHarness.js';

const secrets = {
  'Potential Secrets': {
    'AKIA_ONE_0000': [occ('Inline Script #1', { ruleId: 'aws-key' })],
    'AKIA_TWO_0000': [occ('Inline Script #1', { ruleId: 'aws-key', index: 9 })],
    'sk_live_THREE': [occ('Inline Script #2', { ruleId: 'stripe-key' })],
  },
};
const contentMap = { 'Inline Script #1': 'x', 'Inline Script #2': 'y' };

const btn = (root, id) => root.getElementById(id);
const allDetails = (root) => [...root.querySelectorAll('.scanner-overlay__results details')];
const topLevel = (root) => [...root.querySelectorAll('.scanner-overlay__results > details')];

describe('Expand All opens every details, including secret rule groups (E)', () => {
  test('one click opens every details in results, including rule groups', async () => {
    const { root } = await loadOverlay({ results: secrets, contentMap });
    expect(allDetails(root).some((d) => d.open)).toBe(false);

    btn(root, 'toggle-all-button').click();

    expect(allDetails(root).length).toBeGreaterThan(4);
    expect(allDetails(root).every((d) => d.open)).toBe(true);
    expect(root.querySelectorAll('.sub-section > details').length).toBe(2);
    expect(root.querySelectorAll('.sub-section > details[open]').length).toBe(2);
  });

  test('second click collapses everything and restores the label', async () => {
    const { root } = await loadOverlay({ results: secrets, contentMap });
    const all = btn(root, 'toggle-all-button');
    all.click();
    all.click();
    expect(allDetails(root).some((d) => d.open)).toBe(false);
    expect(all.textContent.trim()).toBe('Expand All');
  });

  test('label flips to Collapse All after expanding', async () => {
    const { root } = await loadOverlay({ results: secrets, contentMap });
    const all = btn(root, 'toggle-all-button');
    all.click();
    expect(all.textContent.trim()).toBe('Collapse All');
  });

  test('interleaving Expand Categories then Expand All still opens rule groups', async () => {
    const { root } = await loadOverlay({ results: secrets, contentMap });
    btn(root, 'toggle-cat-button').click();
    expect(topLevel(root).every((d) => d.open)).toBe(true);
    expect(root.querySelectorAll('.sub-section > details[open]').length).toBe(0);

    btn(root, 'toggle-all-button').click();
    expect(root.querySelectorAll('.sub-section > details[open]').length).toBe(2);
    expect(btn(root, 'toggle-all-button').textContent.trim()).toBe('Collapse All');
  });

  test('Expand All after Expand Categories collapse keeps the button labels in sync', async () => {
    const { root } = await loadOverlay({ results: secrets, contentMap });
    btn(root, 'toggle-all-button').click();
    btn(root, 'toggle-cat-button').click();
    expect(topLevel(root).some((d) => d.open)).toBe(false);
    expect(btn(root, 'toggle-cat-button').textContent.trim()).toBe('Expand Categories');
    expect(btn(root, 'toggle-all-button').textContent.trim()).toBe('Collapse All');
  });

  test('zero secrets: Expand All still opens every other category', async () => {
    const { root } = await loadOverlay({
      results: { Endpoints: { '/api/users': [occ('Inline Script #1')] } },
      contentMap,
    });
    expect(root.querySelector('.sub-section')).toBeNull();
    btn(root, 'toggle-all-button').click();
    expect(allDetails(root).every((d) => d.open)).toBe(true);
  });
});
