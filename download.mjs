import { lookup as lookupDns } from 'node:dns'
import { request } from 'node:https'
import { BlockList, isIP } from 'node:net'
import { httpsImageUrl } from './provider.mjs'

const denied4 = new BlockList()
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
]) denied4.addSubnet(address, bits, 'ipv4')
const public6 = new BlockList()
public6.addSubnet('2000::', 3, 'ipv6')
const proxyMapped = new BlockList()
proxyMapped.addSubnet('198.18.0.0', 15, 'ipv4')
const denied6 = new BlockList()
for (const [address, bits] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
]) denied6.addSubnet(address, bits, 'ipv6')

function publicAddress(address, family) {
  if (family === 4) return !denied4.check(address, 'ipv4')
  return family === 6 && public6.check(address, 'ipv6') && !denied6.check(address, 'ipv6')
}
/** Treat a configured CDN's DNS-assigned fake IP as a proxy destination, never a literal. */
export function imageAddressAllowed(host, address, family, trustedProxyHosts) {
  return publicAddress(address, family)
    || (family === 4 && trustedProxyHosts.includes(host) && proxyMapped.check(address, 'ipv4'))
}

export function downloadImage(value, signal, trustedProxyHosts = []) {
  return fetchImage(value, signal, trustedProxyHosts, 0)
}

function fetchImage(value, signal, trustedProxyHosts, redirects) {
  const limit = 25 * 1024 * 1024
  const url = httpsImageUrl(value)
  const host = url?.hostname.replace(/^\[|\]$/g, '')
  if (!url || url.port || (isIP(host) && !publicAddress(host, isIP(host)))) {
    return Promise.reject(new Error('Image result must use a public HTTPS address.'))
  }
  const deadline = AbortSignal.timeout(30_000)
  const canceled = signal ? AbortSignal.any([signal, deadline]) : deadline
  const lookup = (hostname, options, callback) => {
    lookupDns(hostname, { ...options, all: true }, (error, entries) => {
      if (error) return callback(error)
      const accepted = entries.filter(entry => imageAddressAllowed(hostname, entry.address, entry.family, trustedProxyHosts))
      if (!accepted.length) return callback(new Error('Image host did not resolve to a public network.'))
      if (options.all) return callback(null, accepted)
      callback(null, accepted[0].address, accepted[0].family)
    })
  }
  return new Promise((resolve, reject) => {
    const req = request(url, { lookup, signal: canceled, headers: { Accept: 'image/*' } }, response => {
      const status = response.statusCode ?? 0
      if ([301, 302, 303, 307, 308].includes(status) && response.headers.location && redirects < 3) {
        response.destroy()
        try {
          resolve(fetchImage(new URL(response.headers.location, url).href, canceled, trustedProxyHosts, redirects + 1))
        } catch (error) { reject(error) }
        return
      }
      if (status !== 200 || Number(response.headers['content-length']) > limit) {
        response.destroy()
        reject(new Error('Image download failed or exceeded the size limit.'))
        return
      }
      const chunks = []
      let size = 0
      response.on('data', chunk => {
        size += chunk.length
        if (size > limit) response.destroy(new Error('Image exceeded the size limit.'))
        else chunks.push(chunk)
      })
      response.on('error', reject)
      response.on('end', () => resolve(Buffer.concat(chunks, size)))
    })
    req.on('error', reject)
    req.end()
  })
}
