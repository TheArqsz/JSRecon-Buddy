import { performScan } from './scan-core.js';

self.onmessage = async (event) => {
  try {
    const { allContentSources, serializableRules } = event.data;
    const rules = serializableRules.map(rule => ({
      ...rule,
      regex: new RegExp(rule.regex.source, rule.regex.flags),
    }));
    const findings = await performScan(allContentSources, rules);
    self.postMessage({ status: 'success', data: findings });
  } catch (error) {
    self.postMessage({ status: 'error', message: error.message });
  }
};
