

import { secretRules } from './rules.js';

/**
 * Compiles all regex patterns for the scan.
 * It combines static patterns with dynamic ones based on user settings and secret rules.
 * @param {string[]} parameters - An array of user-defined "interesting parameters".
 * @returns {object} An object containing all regex patterns, grouped by category.
 */
export function getPatterns(parameters) {
  let patterns = {
    Subdomains: {
      regex:
        /\b(?:https?:\/\/)?((?:[a-zA-Z0-9-]+\.)+[a-z]{2,63})(?:\/[^\s"'`]*)?/g,
      group: 1,
      context: "snippet",
    },
    Endpoints: [
      {
        ruleId: "endpoint-bare-url",
        regex: /(["'`])(\/(?!\/)[a-zA-Z0-9_?&=\/\-#.]*)\1/g,
        group: 2,
        context: "snippet",
      },
      {
        // Absolute URLs whose host is localhost, a private/loopback/link-local IP, or a private name
        ruleId: "endpoint-private-url",
        regex: /(["'`])(https?:\/\/(?:localhost|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3}|0\.0\.0\.0|\[::1\]|[a-z0-9.-]+\.(?:local|internal|lan|corp|localhost))(?::\d{1,5})?(?:[\/?#][^"'`\s]*)?)\1/gi,
        group: 2,
        context: "snippet",
      },
      {
        ruleId: "endpoint-fetch-with-method",
        regex: /fetch\s*\(\s*["'`]([^"'`]+)["'`]\s*,\s*\{[^}]{0,200}?method\s*:\s*["'`](\w+)["'`]/gi,
        group: 1,
        methodGroup: 2,
        context: "snippet",
      },
      {
        ruleId: "endpoint-axios-method",
        regex: /axios\s*\.\s*(get|post|put|patch|delete|head|options)\s*\(\s*["'`]([^"'`]+)["'`]/gi,
        group: 2,
        methodGroup: 1,
        context: "snippet",
      },
      {
        ruleId: "endpoint-http-method",
        regex: /\b(?:client|api|http|request|httpClient|apiClient|restClient|service)\s*\.\s*(get|post|put|patch|delete|head|options)\s*\(\s*["'`]([^"'`]+)["'`]/gi,
        group: 2,
        methodGroup: 1,
        context: "snippet",
      },
      {
        ruleId: "endpoint-xhr-open",
        regex: /\.open\s*\(\s*["'`](\w+)["'`]\s*,\s*["'`]([^"'`]+)["'`]/gi,
        group: 2,
        methodGroup: 1,
        context: "snippet",
      },
    ],
    "Source Maps": {
      regex: /\/[#*]\s?sourceMappingURL=([^\s<]+)/g,
      group: 1,
      context: "line",
    },
    "JS Libraries": {
      regex: /\/\*!?[ \n][a-zA-Z0-9\._\- ]+ v([0-9\.]+)/g,
      group: 0,
      context: "line",
    },
    "Potential DOM XSS Sinks": [
      {
        regex: /(?:\.|\[\s*["'])(innerHTML|outerHTML|src|href|action|style|cssText|location)\b(?:["']\s*\])?\s*\+?=(?!=)/gi,
        group: 1,
        context: "snippet",
      },
      {
        regex: /(?<![\w$.])(?<!\b(?:const|let|var)\s+)(location)\s*\+?=(?![=>])/g,
        group: 1,
        context: "snippet",
      },
      {
        regex: /\bnew\s+(Function)\s*\(/g,
        group: 1,
        context: "snippet",
      },
      {
        regex: /(?:\.|\b)(insertAdjacentHTML|write|writeln|replace|open|setAttribute|assign|html|append|prepend|after|before|parseHTML|eval|setTimeout|setInterval)\s*\(/gi,
        group: 1,
        context: "snippet",
      },
    ],
    "Interesting Parameters": {
      regex:
        parameters && parameters.length > 0
          ? new RegExp(`[?&"']((${parameters.join("|")}))\\s*[:=]`, "gi")
          : null,
      group: 1,
      context: "snippet",
    },
    "Potential NPM Packages": [
      {
        // Finds scoped package names in "name" fields, like in a package.json
        regex: /"name":\s*"(@[a-z0-9-~][a-z0-9-._~]*\/[a-z0-9-~][a-z0-9-._~]*)"/g,
        group: 1,
        context: "line",
      },
      {
        // Finds scoped package names in import/require statements
        regex: /(?:from|require\()\s*['"](@[a-z0-9-~][a-z0-9-._~]*\/[a-z0-9-~][a-z0-9-._~]*)['"]/g,
        group: 1,
        context: "line",
      },
    ],
    "GraphQL": [
      {
        regex: /(["'`])((?:https?:\/\/[^\/"'`\s?#]+)?(?:\/(?!graphql(?![^\/"'`\s?#]))[^\/"'`\s?#]+)*\/graphql(?:\/[^\/"'`\s?#]+)*\/?)(?:[?#][^"'`]*)?\1/g,
        group: 2,
        context: "line",
      },
      {
        regex: /(?:query|mutation|subscription)\s+[a-zA-Z0-9_]+\s*[({]|gql\s*`/g,
        group: 0,
        context: "snippet",
      },
      {
        regex: /__schema\s*\{|__type\s*\(/g,
        group: 0,
        context: "snippet",
      }
    ],
  };
  for (const rule of secretRules) {
    if (!patterns["Potential Secrets"]) {
      patterns["Potential Secrets"] = [];
    }
    patterns["Potential Secrets"].push({
      regex: new RegExp(rule.regex, "gi"),
      group: rule.group ?? 0,
      context: "snippet",
      ruleId: rule.id,
      ruleEntropy: rule.entropy ?? 0,
    });
  }
  return patterns;
}
