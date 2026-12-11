import { shannonEntropy, getLineAndColumn, matchAllWithTimeout, decodeWithOriginalMap } from '../utils/coreUtils.js';

/**
 * Executes the CPU-intensive secret scanning logic asynchronously.
 *
 * This function processes each content source and then yields control back to
 * the event loop. This prevents it from blocking the thread for too long,
 * allowing the extension to remain responsive to other events.
 *
 * @param {Array<{source: string, content: string, isTooLarge: boolean}>} allContentSources
 * An array of content objects to scan.
 * @param {Array<object>} secretRules
 * An array of rule objects containing live RegExp objects to match against the content.
 * @returns {Promise<Array<object>>}
 * A promise that resolves with an array of finding objects.
 */
export async function performScan(allContentSources, secretRules) {
  const findings = [];
  const MAX_MATCHES_PER_RULE = 1000;

  for (const { source, content, isTooLarge } of allContentSources) {
    if (!content || isTooLarge) continue;

    const decoded = decodeWithOriginalMap(content);
    for (const rule of secretRules) {
      let matchCount = 0;
      try {
        const matches = matchAllWithTimeout(rule.regex, decoded.text);
        for (const match of matches) {
          if (matchCount++ > MAX_MATCHES_PER_RULE) {
            console.warn(`[JS Recon Buddy] Rule ${rule.id} exceeds max matches for ${source} - skipping remaining`);
            break;
          }

          const secret = match[rule.group || 0];

          if (rule.entropy && shannonEntropy(secret) < rule.entropy) {
            continue;
          }

          const { line, column } = getLineAndColumn(content, decoded.toOriginalSpan(match.index, match[0].length).start);
          const finding = {
            id: rule.id,
            description: rule.description,
            secret: secret,
            source: source,
            isSourceTooLarge: isTooLarge,
            line: line,
            column: column
          };
          if (secret) {
            const secretSpan = decoded.toOriginalSpan(match.index + match[0].indexOf(secret), secret.length);
            if (content.slice(secretSpan.start, secretSpan.start + secretSpan.length) !== secret) {
              finding.start = secretSpan.start;
              finding.length = secretSpan.length;
            }
          }
          findings.push(finding);
        }
      } catch (error) {
        console.warn('[JS Recon Buddy] Error processing rule %s on %s: %s', rule.id, source, error.message);
        continue
      }
    }
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  return findings;
}
