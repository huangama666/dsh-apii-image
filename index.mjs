import { createImageService } from './provider.mjs'
import { buildTools } from './tools.mjs'

export { createImageService, ImageServiceError, models } from './provider.mjs'

export const name = 'apii-image-local'
export const inject = ['credentials', 'tools', 'attachments']

export function apply(ctx, config = {}) {
  const credentialRef = config.credentialRef ?? 'APII_IMAGE_API_KEY'
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(credentialRef)) throw new Error('Invalid APII credential reference.')
  const trustedProxyHosts = config.trustedProxyImageHosts ?? []
  if (!Array.isArray(trustedProxyHosts) || trustedProxyHosts.some(host =>
    typeof host !== 'string' || !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(host))) {
    throw new Error('Invalid APII trustedProxyImageHosts. Use exact lowercase DNS hostnames.')
  }
  const image = createImageService({
    resolveKey: async () => (await ctx.credentials.resolve(credentialRef))?.value,
    timeoutMs: config.timeoutMs,
    defaultModel: config.defaultModel,
  })
  ctx.provide('apiiImage', image)
  const logPreviewError = error => {
    const message = String(error?.code ?? error?.message ?? 'unknown').replace(/sk-[a-z0-9-]{12,}/gi, '[redacted]').slice(0, 160)
    console.warn('[apii-image] Could not create durable preview:', message)
  }
  for (const tool of buildTools(image, ctx.attachments, trustedProxyHosts, logPreviewError)) {
    ctx.effect(() => ctx.tools.register(tool))
  }
}
