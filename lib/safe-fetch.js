// GET a URL that came from outside data (a saved posting link, or a link found
// on a posting page). Only public http(s) addresses on the standard ports are
// reachable: every hop is checked, and the address the socket connects to is
// the one that was checked, so DNS rebinding cannot redirect the request.
//
// This is why link checks do not use retry.fetch: it cannot pin resolved
// addresses. Trigger still owns retries, at the task level.
import http from 'node:http';
import https from 'node:https';
import { lookup as dnsLookup } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';

const blocked = new BlockList();
for (const [address, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4],
  ['240.0.0.0', 4]]) blocked.addSubnet(address, prefix, 'ipv4');

// Only global unicast IPv6 is allowed, minus the tunnelling and documentation
// ranges inside it. This also rejects ::1, fc00::/7, fe80::/10 and mapped IPv4.
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
for (const [address, prefix] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]]) blocked.addSubnet(address, prefix, 'ipv6');

export function isPublicAddress(address) {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  if (family === 6) return globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
  return false;
}

const refuse = message => Object.assign(new Error(message), { code: 'UNSAFE_URL' });

export function publicHttpUrl(value) {
  let url;
  try { url = new URL(String(value || '')); }
  catch { throw refuse('Not a valid web address'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw refuse('Only http and https links can be checked');
  if (url.username || url.password) throw refuse('Links with credentials are not allowed');
  if (url.port) throw refuse('Only the standard web ports are allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (isIP(host) ? !isPublicAddress(host) : !host.includes('.') || /\.(local|localhost|internal|home|lan|arpa)$/.test(host))
    throw refuse('That address is not on the public internet');
  return url;
}

export function guardedLookup(resolve = dnsLookup) {
  return (hostname, options, callback) => resolve(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error);
    if (!addresses.length || addresses.some(entry => !isPublicAddress(entry.address)))
      return callback(refuse('That address is not on the public internet'));
    return options.all ? callback(null, addresses) : callback(null, addresses[0].address, addresses[0].family);
  });
}

const HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
  'accept-language': 'en-GB,en;q=0.9',
  'accept-encoding': 'gzip, deflate, br',
};
const MAX_BYTES = 3_000_000;

function once(url, { timeoutMs, lookup }) {
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? https : http).get(url, {
      headers: HEADERS, lookup, signal: AbortSignal.timeout(timeoutMs), agent: false,
    }, response => {
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_BYTES) return request.destroy(new Error('Page is too large to check'));
        chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => {
        try {
          let body = Buffer.concat(chunks);
          const encoding = String(response.headers['content-encoding'] || '').toLowerCase();
          const limit = { maxOutputLength: MAX_BYTES * 3 };
          if (encoding === 'gzip') body = gunzipSync(body, limit);
          else if (encoding === 'br') body = brotliDecompressSync(body, limit);
          else if (encoding === 'deflate') body = inflateSync(body, limit);
          resolve({ status: response.statusCode, location: response.headers.location || '', body: body.toString('utf8') });
        } catch (error) { reject(error); }
      });
    });
    request.on('error', reject);
  });
}

// Returns { status, url (after redirects), body }.
export async function safeFetch(input, { timeoutMs = 15_000, maxRedirects = 5, resolve } = {}) {
  let url = publicHttpUrl(input);
  const lookup = guardedLookup(resolve);
  for (let hop = 0; ; hop++) {
    const response = await once(url, { timeoutMs, lookup });
    if (![301, 302, 303, 307, 308].includes(response.status) || !response.location)
      return { status: response.status, url: url.href, body: response.body };
    if (hop >= maxRedirects) throw new Error('Too many redirects');
    url = publicHttpUrl(new URL(response.location, url).href);
  }
}
