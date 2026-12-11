import { describe, test, expect } from '@jest/globals';
import { isFetchAllowed, isBlockedHttpUrl } from '../../src/utils/urlPolicy.js';

const PUBLIC = 'https://app.example.com/index.html';
const PRIVATE = 'http://localhost:8000/';
const FILE = 'file:///home/user/index.html';
const ABOUT = 'about:blank';
const EXTENSION = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/src/popup/popup.html';

describe('isFetchAllowed', () => {
  test.each([
    ['same origin as a public page', 'https://app.example.com/a.js', PUBLIC, true],
    ['public host from a public page', 'https://cdn.example.com/a.js', PUBLIC, true],
    ['public host with no page URL', 'https://cdn.example.com/a.js', undefined, true],
    ['data: URL', 'data:text/javascript,alert(1)', PUBLIC, true],
    ['localhost from a private page', 'http://localhost/a.js', PRIVATE, true],
    ['localhost from a file page', 'http://localhost/a.js', FILE, true],
    ['public host from a file page', 'https://cdn.example.com/a.js', FILE, true],
    ['localhost from a public page', 'http://localhost/a.js', PUBLIC, false],
    ['localhost with no page URL', 'http://localhost/a.js', undefined, false],
    ['localhost from an about: page', 'http://localhost/a.js', ABOUT, false],
    ['localhost from an extension page', 'http://localhost/a.js', EXTENSION, false],
    ['unparseable page URL', 'http://localhost/a.js', 'not a url', false],
    ['same origin with credentials', 'https://user@app.example.com/a.js', PUBLIC, false],
    ['username and password', 'https://user:pw@cdn.example.com/a.js', PUBLIC, false],
    ['ftp scheme', 'ftp://cdn.example.com/a.js', PUBLIC, false],
    ['file scheme from a file page', 'file:///etc/passwd', FILE, false],
    ['unparseable target', 'not a url', PUBLIC, false],
    ['AWS metadata from a private page', 'http://169.254.169.254/latest/meta-data/', PRIVATE, false],
    ['AWS metadata from a public page', 'http://169.254.169.254/latest/meta-data/', PUBLIC, false],
    ['GCP metadata host', 'http://metadata.google.internal/', PRIVATE, false],
    ['Alibaba metadata host', 'http://100.100.100.200/', PRIVATE, false],
    ['IPv6 metadata host', 'http://[fd00:ec2::254]/', PRIVATE, false],
    ['localhost.localhost subdomain', 'http://foo.localhost/', PUBLIC, false],
    ['localhost with trailing dot', 'http://localhost./a.js', PUBLIC, false],
    ['single-label host', 'http://intranet/a.js', PUBLIC, false],
    ['.local host', 'http://printer.local/', PUBLIC, false],
    ['.internal host', 'http://db.internal/', PUBLIC, false],
    ['0/8 address', 'http://0.0.0.1/', PUBLIC, false],
    ['10/8 address', 'http://10.1.2.3/', PUBLIC, false],
    ['100.64/10 low edge', 'http://100.64.0.1/', PUBLIC, false],
    ['100.64/10 high edge', 'http://100.127.255.1/', PUBLIC, false],
    ['just outside 100.64/10', 'http://100.128.0.1/', PUBLIC, true],
    ['127/8 address', 'http://127.0.0.1/', PUBLIC, false],
    ['169.254/16 address', 'http://169.254.1.1/', PUBLIC, false],
    ['172.16/12 low edge', 'http://172.16.0.1/', PUBLIC, false],
    ['172.16/12 high edge', 'http://172.31.0.1/', PUBLIC, false],
    ['just outside 172.16/12', 'http://172.32.0.1/', PUBLIC, true],
    ['192.168/16 address', 'http://192.168.1.1/', PUBLIC, false],
    ['public IPv4', 'http://8.8.8.8/', PUBLIC, true],
    ['decimal loopback 2130706433', 'http://2130706433/', PUBLIC, false],
    ['hex loopback 0x7f.1', 'http://0x7f.1/', PUBLIC, false],
    ['short loopback 127.1', 'http://127.1/', PUBLIC, false],
    ['octal loopback 0177.0.0.1', 'http://0177.0.0.1/', PUBLIC, false],
    ['IPv6 loopback ::1', 'http://[::1]/', PUBLIC, false],
    ['IPv6 link-local fe80::', 'http://[fe80::1]/', PUBLIC, false],
    ['IPv6 unique local fc00::/7', 'http://[fc00::1]/', PUBLIC, false],
    ['IPv4-mapped loopback', 'http://[::ffff:127.0.0.1]/', PUBLIC, false],
    ['global IPv6 2001:db8::', 'http://[2001:db8::1]/', PUBLIC, true],
    ['global IPv6 2606:4700::', 'http://[2606:4700::1111]/', PUBLIC, true],
    ...[
      '169.254.170.2', '169.254.170.23', '[fd00:ec2::23]', '168.63.129.16', '[fd20:ce::254]',
      '[fd00:c1::a9fe:a9fe]', '192.0.0.192', 'metadata.tencentyun.com', '[fd00:a9fe:a9fe::1]',
      'api.metadata.cloud.ibm.com', '[fe80::a9fe:a9fe]',
    ].map((host) => [`metadata ${host} from a private page`, `http://${host}/`, PRIVATE, false]),
  ])('%s', (_name, target, page, expected) => {
    expect(isFetchAllowed(target, page)).toBe(expected);
  });

  test('the numeric loopback spellings are normalised to 127.0.0.1 by the URL parser', () => {
    for (const spelling of ['http://2130706433/', 'http://0x7f.1/', 'http://127.1/', 'http://0177.0.0.1/']) {
      expect(new URL(spelling).hostname).toBe('127.0.0.1');
    }
  });
});

describe('isBlockedHttpUrl', () => {
  test.each([
    ['relative source map', 'app.js.map', PUBLIC, false],
    ['data: source map', 'data:application/json,{}', PUBLIC, false],
    ['public https source map', 'https://cdn.example.com/app.js.map', PUBLIC, false],
    ['loopback http source map', 'http://127.0.0.1/app.js.map', PUBLIC, true],
    ['private host from a public page', 'http://10.0.0.5/app.js', PUBLIC, true],
    ['non-http scheme is not listed', 'ftp://10.0.0.5/app.js', PUBLIC, false],
  ])('%s', (_name, url, page, expected) => {
    expect(isBlockedHttpUrl(url, page)).toBe(expected);
  });
});
