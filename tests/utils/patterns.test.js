import { jest, describe, beforeEach, test, expect } from '@jest/globals';

describe('getPatterns', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  test('should return all default patterns when no parameters are provided', async () => {
    jest.unstable_mockModule('../../src/utils/rules.js', () => ({
      secretRules: []
    }));

    const { getPatterns } = await import('../../src/utils/patterns.js');
    const patterns = getPatterns([]);

    expect(patterns.Subdomains).toBeDefined();
    expect(patterns.Endpoints).toBeDefined();
    expect(patterns['Source Maps']).toBeDefined();
    expect(patterns['JS Libraries']).toBeDefined();
    expect(patterns['Potential DOM XSS Sinks']).toBeDefined();
    expect(patterns.Subdomains.regex).toBeInstanceOf(RegExp);
  });

  test('should set "Interesting Parameters" regex to null when parameters array is empty', async () => {
    jest.unstable_mockModule('../../src/utils/rules.js', () => ({ secretRules: [] }));
    const { getPatterns } = await import('../../src/utils/patterns.js');

    const patterns = getPatterns([]);
    expect(patterns['Interesting Parameters'].regex).toBeNull();
  });

  test('should correctly build the regex for "Interesting Parameters" when provided', async () => {
    jest.unstable_mockModule('../../src/utils/rules.js', () => ({ secretRules: [] }));
    const { getPatterns } = await import('../../src/utils/patterns.js');

    const parameters = ['redirect_uri', 'token', 'client_id'];
    const patterns = getPatterns(parameters);

    const expectedRegexSource = '[?&"\']((redirect_uri|token|client_id))\\s*[:=]';

    expect(patterns['Interesting Parameters'].regex).toBeInstanceOf(RegExp);
    expect(patterns['Interesting Parameters'].regex.source).toBe(expectedRegexSource);
    expect(patterns['Interesting Parameters'].regex.flags).toBe('gi');
  });

  test('should correctly compile "Potential Secrets" from the imported secretRules', async () => {
    jest.unstable_mockModule('../../src/utils/rules.js', () => ({
      secretRules: [
        {
          id: 'aws-access-key',
          regex: 'AKIA[0-9A-Z]{16}',
          entropy: 3.5,
          group: 0
        },
        {
          id: 'generic-api-key',
          regex: '[aA][pP][iI]_?[kK][eE][yY]="([^"]+)"',
          group: 1
        },
        {
          id: 'slack-webhook',
          regex: 'T[a-zA-Z0-9_]{8}/B[a-zA-Z0-9_]{8}/[a-zA-Z0-9_]{24}',
          group: undefined,
        }
      ]
    }));
    const { getPatterns } = await import('../../src/utils/patterns.js');

    const patterns = getPatterns([]);
    const potentialSecrets = patterns['Potential Secrets'];

    expect(potentialSecrets).toBeDefined();
    expect(Array.isArray(potentialSecrets)).toBe(true);
    expect(potentialSecrets.length).toBe(3);

    expect(potentialSecrets[0].ruleId).toBe('aws-access-key');
    expect(potentialSecrets[0].regex).toBeInstanceOf(RegExp);
    expect(potentialSecrets[0].regex.source).toBe('AKIA[0-9A-Z]{16}');
    expect(potentialSecrets[0].ruleEntropy).toBe(3.5);

    expect(potentialSecrets[1].ruleId).toBe('generic-api-key');
    expect(potentialSecrets[1].regex.source).toBe('[aA][pP][iI]_?[kK][eE][yY]="([^"]+)"');
    expect(potentialSecrets[1].ruleEntropy).toBe(0);

    expect(potentialSecrets[2].ruleId).toBe('slack-webhook');
    expect(potentialSecrets[2].group).toBe(0);
  });

  test('should include correct patterns for "Potential NPM Packages"', async () => {
    jest.unstable_mockModule('../../src/utils/rules.js', () => ({
      secretRules: []
    }));
    const { getPatterns } = await import('../../src/utils/patterns.js');

    const patterns = getPatterns([]);
    const npmPatterns = patterns['Potential NPM Packages'];

    expect(npmPatterns).toBeDefined();
    expect(Array.isArray(npmPatterns)).toBe(true);
    expect(npmPatterns.length).toBe(2);

    expect(npmPatterns[0].regex).toBeInstanceOf(RegExp);
    expect(npmPatterns[0].regex.source).toBe(
      '"name":\\s*"(@[a-z0-9-~][a-z0-9-._~]*\\/[a-z0-9-~][a-z0-9-._~]*)"'
    );
    expect(npmPatterns[0].group).toBe(1);

    expect(npmPatterns[1].regex).toBeInstanceOf(RegExp);
    expect(npmPatterns[1].regex.source).toBe(
      '(?:from|require\\()\\s*[\'"](@[a-z0-9-~][a-z0-9-._~]*\\/[a-z0-9-~][a-z0-9-._~]*)[\'"]'
    );
    expect(npmPatterns[1].group).toBe(1);
  });

  test('should report property assignment but not comparisons in "Potential DOM XSS Sinks"', async () => {
    jest.unstable_mockModule('../../src/utils/rules.js', () => ({ secretRules: [] }));
    const { getPatterns } = await import('../../src/utils/patterns.js');

    const [assignmentRule] = getPatterns([])['Potential DOM XSS Sinks'];
    const groups = (input) => [...input.matchAll(assignmentRule.regex)].map((m) => m[1]);

    expect(groups('el.innerHTML = x')).toEqual(['innerHTML']);
    expect(groups('a.href=b')).toEqual(['href']);
    expect(groups('el.innerHTML+=x')).toEqual(['innerHTML']);
    expect(groups('a.src==b')).toEqual([]);
    expect(groups('a.src === b')).toEqual([]);
    expect(groups('a.href!=b')).toEqual([]);
    expect(groups('a.src<=b')).toEqual([]);
  });

  describe('DOM XSS sink shapes', () => {
    const loadSinkRules = async () => {
      jest.unstable_mockModule('../../src/utils/rules.js', () => ({ secretRules: [] }));
      const { getPatterns } = await import('../../src/utils/patterns.js');
      return getPatterns([])['Potential DOM XSS Sinks'];
    };
    const findings = (rules, input) =>
      rules.flatMap((rule) => [...input.matchAll(rule.regex)].map((m) => m[1]));

    test.each([
      ['el["innerHTML"]=x', 'innerHTML'],
      ["el['outerHTML'] = x", 'outerHTML'],
      ['el [ "src" ] += x', 'src'],
      ["el [ 'outerHTML' ] = x", 'outerHTML'],
      ["window [ 'location' ] = x", 'location'],
      ["el['href']=x", 'href'],
      ['el["innerHTML"]+=x', 'innerHTML'],
      ['window.location=x', 'location'],
      ['document.location = x', 'location'],
      ['window["location"]=x', 'location'],
      ['location=x', 'location'],
      ['location = x', 'location'],
      ['location += x', 'location'],
      ['const a = 1; location = x', 'location'],
      ['new Function(x)', 'Function'],
      ['new Function (x)', 'Function'],
      ["const f = new Function('a', b)", 'Function'],
    ])('reports %s as %s', async (input, expected) => {
      const rules = await loadSinkRules();
      expect(findings(rules, input)).toEqual([expected]);
    });

    test.each([
      'location==x',
      'location===x',
      'geolocation=x',
      'Function(x)',
      'new function(x)',
      'el.innerHTML == x',
      'history.listen(location => x)',
      'const a = x.location;',
      'if (x.location === y) {}',
      'const location = useLocation()',
      'let location = x',
      'var location=x',
      'const  location = x',
    ])('does not report %s', async (input) => {
      const rules = await loadSinkRules();
      expect(findings(rules, input)).toEqual([]);
    });
  });

  describe('GraphQL endpoint rule', () => {
    const loadGraphqlRule = async () => {
      jest.unstable_mockModule('../../src/utils/rules.js', () => ({ secretRules: [] }));
      const { getPatterns } = await import('../../src/utils/patterns.js');
      return getPatterns([]).GraphQL[0];
    };
    const endpoints = (rule, input) => [...input.matchAll(rule.regex)].map((m) => m[2]);

    test.each([
      ['uri:"https://x.io/graphql/"', 'https://x.io/graphql/'],
      ['uri:"/graphql/v1"', '/graphql/v1'],
      ['fetch("/graphql")', '/graphql'],
      ["const u = '/api/v1/graphql?x=1';", '/api/v1/graphql'],
      ['`https://api.example.com/v1/graphql`', 'https://api.example.com/v1/graphql'],
      ['"https://x.io:8443/a/b/graphql#top"', 'https://x.io:8443/a/b/graphql'],
      ['"/v2/graphql"', '/v2/graphql'],
    ])('reports %s as endpoint %s', async (input, expected) => {
      const rule = await loadGraphqlRule();
      expect(endpoints(rule, input)).toEqual([expected]);
    });

    test.each(['"/graphqlite"', '"/mygraphql"', '"graphql"', 'graphql/"'])(
      'does not report %s',
      async (input) => {
        const rule = await loadGraphqlRule();
        expect(endpoints(rule, input)).toEqual([]);
      }
    );

    test('finishes quickly on a long unterminated path', async () => {
      const rule = await loadGraphqlRule();
      const input = `"${'/a'.repeat(25000)}`;
      const start = performance.now();
      endpoints(rule, input);
      expect(performance.now() - start).toBeLessThan(200);
    });

    test('finishes quickly on a long unterminated repeated graphql path', async () => {
      const rule = await loadGraphqlRule();
      const input = `"${'/graphql'.repeat(6000)}`;
      const start = performance.now();
      endpoints(rule, input);
      expect(performance.now() - start).toBeLessThan(200);
    });

    test('finishes quickly on a long run of quote characters', async () => {
      const rule = await loadGraphqlRule();
      const start = performance.now();
      endpoints(rule, '"'.repeat(50000));
      expect(performance.now() - start).toBeLessThan(200);
    });
  });

  describe('private URL endpoint rule', () => {
    const loadPrivateUrlRule = async () => {
      jest.unstable_mockModule('../../src/utils/rules.js', () => ({ secretRules: [] }));
      const { getPatterns } = await import('../../src/utils/patterns.js');
      return getPatterns([]).Endpoints.find((rule) => rule.ruleId === 'endpoint-private-url');
    };
    const urls = (rule, input) => [...input.matchAll(rule.regex)].map((m) => m[2]);

    test.each([
      ['"http://10.0.0.5/v1"', 'http://10.0.0.5/v1'],
      ["'https://192.168.1.10:8080/api'", 'https://192.168.1.10:8080/api'],
      ['"http://localhost:3000/x"', 'http://localhost:3000/x'],
      ['"http://127.0.0.1/"', 'http://127.0.0.1/'],
      ['`http://internal.corp.local/a`', 'http://internal.corp.local/a'],
      ['"http://169.254.169.254/latest/meta-data"', 'http://169.254.169.254/latest/meta-data'],
      ['"http://172.16.4.2/x?y=1"', 'http://172.16.4.2/x?y=1'],
      ['"http://172.31.255.1"', 'http://172.31.255.1'],
      ['"http://0.0.0.0:9000"', 'http://0.0.0.0:9000'],
      ['"http://[::1]:8080/a"', 'http://[::1]:8080/a'],
      ['"https://printer.lan/status"', 'https://printer.lan/status'],
      ['"http://app.localhost:3000"', 'http://app.localhost:3000'],
      ['"http://localhost"', 'http://localhost'],
    ])('reports %s as %s', async (input, expected) => {
      const rule = await loadPrivateUrlRule();
      expect(urls(rule, input)).toEqual([expected]);
    });

    test.each([
      '"https://8.8.8.8/dns"',
      '"http://172.32.0.1/"',
      '"http://192.169.0.1/"',
      '"http://172.15.0.1/"',
      '"http://notlocalhost.com/"',
      '"http://localhost.evil.com/"',
      '"http://evil.com/10.0.0.5"',
      '"http://10.0.0.5.evil.com/"',
      '"http://example.local.evil.com/"',
      '"//10.0.0.5/x"',
      '"/api/v1"',
      'http://10.0.0.5/',
    ])('does not report %s', async (input) => {
      const rule = await loadPrivateUrlRule();
      expect(urls(rule, input)).toEqual([]);
    });

    test('finishes quickly on a long unterminated host', async () => {
      const rule = await loadPrivateUrlRule();
      const start = performance.now();
      urls(rule, `"http://${'a.'.repeat(25000)}`);
      expect(performance.now() - start).toBeLessThan(200);
    });

    test('finishes quickly on a long run of private-looking octets', async () => {
      const rule = await loadPrivateUrlRule();
      const start = performance.now();
      urls(rule, `"http://10.${'1.'.repeat(25000)}`);
      expect(performance.now() - start).toBeLessThan(200);
    });

    test('finishes quickly on repeated quoted scheme prefixes', async () => {
      const rule = await loadPrivateUrlRule();
      const start = performance.now();
      urls(rule, '"http://a'.repeat(10000));
      expect(performance.now() - start).toBeLessThan(200);
    });
  });
});
