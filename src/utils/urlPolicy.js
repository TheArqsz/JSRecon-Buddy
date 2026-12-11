/**
 * Cloud metadata, credential and platform endpoints, never fetched from any page.
 */
const CLOUD_METADATA_HOSTS = new Set([
  '169.254.169.254', // AWS, Azure, GCP, Oracle, OpenStack, DigitalOcean, IBM, Huawei, Akamai
  'fd00:ec2::254', // AWS EC2, IPv6
  '169.254.170.2', // AWS ECS task credentials
  '169.254.170.23', // AWS EKS Pod Identity
  'fd00:ec2::23', // AWS EKS Pod Identity, IPv6
  'metadata.google.internal', // GCP
  'fd20:ce::254', // GCP, IPv6
  '168.63.129.16', // Azure WireServer
  '100.100.100.200', // Alibaba Cloud
  'metadata.tencentyun.com', // Tencent Cloud
  'fd00:c1::a9fe:a9fe', // Oracle Cloud, IPv6
  '192.0.0.192', // Oracle Compute Classic
  'api.metadata.cloud.ibm.com', // IBM Cloud VPC
  'fd00:a9fe:a9fe::1', // Akamai (Linode), IPv6
  'fe80::a9fe:a9fe', // OpenStack and Akamai, IPv6 link-local
]);

function normalizeHost(hostname) {
  return hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
}

function isPrivateHost(host) {
  if (host.includes(':')) {
    const firstHextet = parseInt(host.split(':')[0] || '0', 16);
    return (firstHextet & 0xe000) !== 0x2000;
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const [a, b] = host.split('.').map(Number);
    return a === 0 || a === 10 || a === 127
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168);
  }
  return !host.includes('.')
    || host.endsWith('.localhost')
    || host.endsWith('.local')
    || host.endsWith('.internal');
}

function isPrivatePage(pageUrl) {
  let page;
  try {
    page = new URL(pageUrl);
  } catch {
    return false;
  }
  if (page.protocol === 'file:') return true;
  return ['http:', 'https:'].includes(page.protocol) && isPrivateHost(normalizeHost(page.hostname));
}

/**
 * Decides whether the extension may fetch `target` on behalf of a page at `pageUrl`.
 * Private targets (loopback, RFC 1918, ...) are only allowed from a private page.
 * @param {string} target - The URL to fetch.
 * @param {string} [pageUrl] - The URL of the scanned page.
 * @returns {boolean}
 */
export function isFetchAllowed(target, pageUrl) {
  let url;
  try {
    url = new URL(target);
  } catch {
    return false;
  }
  if (url.protocol === 'data:') return true;
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;

  const host = normalizeHost(url.hostname);
  if (CLOUD_METADATA_HOSTS.has(host)) return false;
  if (!isPrivateHost(host)) return true;
  return isPrivatePage(pageUrl);
}

/**
 * True for an http(s) address that isFetchAllowed would refuse. Relative
 * addresses are resolved against `pageUrl` first.
 * @param {string} url - An absolute or relative URL.
 * @param {string} [pageUrl] - The URL of the scanned page.
 * @returns {boolean}
 */
export function isBlockedHttpUrl(url, pageUrl) {
  let target;
  try {
    target = new URL(url, pageUrl);
  } catch {
    return false;
  }
  return ['http:', 'https:'].includes(target.protocol) && !isFetchAllowed(target.href, pageUrl);
}
