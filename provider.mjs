const API = 'https://ai.apii.cn'
const referenceLimit = 10 * 1024 * 1024
const bananaRatios = ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9', '21:9']
const gptRows = [
  ['gpt-image-2', 'GPT Image 2 标准版'],
  ['gpt-image-2.0-4k', 'GPT Image 2.0 4K'],
  ['gpt-image-2.5-sunburst', 'GPT Image 2.5 Sunburst'],
  ['gpt-image-2.5-sunburst-4k', 'GPT Image 2.5 Sunburst 4K'],
  ['gpt-image-2.5-flare', 'GPT Image 2.5 Flare'],
  ['gpt-image-2.5-flare-4k', 'GPT Image 2.5 Flare 4K'],
  ['gpt-image-2.0-official', 'GPT Image 2.0 官方'],
  ['gpt-image-2.5-sunburst-official', 'GPT Image 2.5 Sunburst 官方'],
  ['gpt-image-2.5-flare-official', 'GPT Image 2.5 Flare 官方'],
  ['gpt-image-2.6-sunburst', 'GPT Image 2.6 Sunburst'],
  ['gpt-image-2.6-flare', 'GPT Image 2.6 Flare'],
]

export const models = Object.freeze([
  ...gptRows.map(([id, name]) => Object.freeze({
    id, name, family: 'gpt', gif: id.startsWith('gpt-image-2.6-'),
  })),
  Object.freeze({ id: 'gemini-3-pro-image-preview', name: 'Nano Banana Pro', family: 'banana', gif: false }),
])
const modelById = new Map(models.map(model => [model.id, model]))
const commonFields = ['model', 'prompt', 'aspect_ratio', 'response_format', 'async']
const gptFields = ['size', 'quality', 'output_format']
const motionFields = ['frame_count', 'frame_duration_ms', 'stream']

export class ImageServiceError extends Error {
  constructor(code, message, status) {
    super(message)
    this.name = 'ImageServiceError'
    this.code = code
    this.status = status
  }
}

function invalid(message) {
  return new ImageServiceError('invalid_request', message, 400)
}

export function httpsImageUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url : undefined
  } catch {
    return undefined
  }
}

function checkReference(value, label) {
  if (typeof value !== 'string' || !value) throw invalid(label + ' 必须是图片 URL、Base64 或 Data URL。')
  if (httpsImageUrl(value)) return
  const base64 = value.replace(/^data:image\/(?:jpeg|png|webp);base64,/i, '')
  if (base64.length > Math.ceil(referenceLimit / 3) * 4 || Buffer.from(base64, 'base64').byteLength > referenceLimit) {
    throw invalid(label + ' 不能超过 10 MB。')
  }
  if (!base64 || Buffer.from(base64, 'base64').toString('base64') !== base64) {
    throw invalid(label + ' 需要有效的 Base64 或公开 HTTPS 图片直链。')
  }
}

function choice(input, key, values) {
  if (input[key] !== undefined && !values.includes(input[key])) {
    throw invalid(key + ' 可选值：' + values.join('、'))
  }
}

function integer(value, min, max, step, name) {
  if (value !== undefined && (!Number.isInteger(value) || value < min || value > max || value % step)) {
    throw invalid(name + ' 必须是 ' + min + '–' + max + ' 之间 ' + step + ' 的整数倍。')
  }
}

function buildRequest(input, mode, defaultModel) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('图片请求必须是对象。')
  const model = modelById.get(input.model ?? defaultModel)
  if (!model) throw invalid('未识别的图片模型。请从图片模型列表中选择。')
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : ''
  if (!prompt) throw invalid('请输入图片生成或编辑要求。')
  const gpt = model.family === 'gpt'
  const allowed = new Set([
    ...commonFields,
    ...(gpt ? gptFields : ['image_size']),
    ...(model.gif ? motionFields : []),
    ...(mode === 'edit' ? ['images', 'mask'] : []),
  ])
  for (const field of Object.keys(input)) {
    if (!allowed.has(field)) throw invalid(model.name + ' 的此操作不支持参数 ' + field + '。')
  }
  for (const key of ['async', 'stream']) {
    if (input[key] !== undefined && typeof input[key] !== 'boolean') throw invalid(key + ' 必须是布尔值。')
  }
  choice(input, 'response_format', ['url', 'b64_json'])
  if (input.async && input.response_format === 'b64_json') throw invalid('异步任务仅支持 URL 返回。')
  if (input.async && input.stream) throw invalid('流式返回需要使用同步请求。')
  if (gpt) {
    if (input.output_format === 'gif' && !model.gif) throw invalid('GIF 需要 GPT Image 2.6。')
    choice(input, 'quality', ['auto', 'low', 'medium', 'high'])
    choice(input, 'output_format', model.gif ? ['png', 'jpeg', 'webp', 'gif'] : ['png', 'jpeg', 'webp'])
    if (input.size !== undefined && !/^(?:auto|[1-9]\d{0,4}x[1-9]\d{0,4})$/.test(input.size)) {
      throw invalid('size 使用 WIDTHxHEIGHT 或 auto。')
    }
    if (input.aspect_ratio !== undefined) {
      const ratio = /^([1-9]\d{0,6}):([1-9]\d{0,6})$/.exec(input.aspect_ratio)
      if (!ratio || Math.max(+ratio[1], +ratio[2]) > Math.min(+ratio[1], +ratio[2]) * 3) {
        throw invalid('aspect_ratio 使用正整数 n:m，长短边比例不超过 3:1。')
      }
    }
  } else {
    choice(input, 'image_size', ['1K', '2K', '4K'])
    choice(input, 'aspect_ratio', bananaRatios)
  }
  const gif = input.output_format === 'gif'
  if (gif && (input.stream || input.mask !== undefined)) throw invalid('GIF 不支持 stream=true 或局部重绘遮罩。')
  if (!gif && (input.frame_count !== undefined || input.frame_duration_ms !== undefined)) {
    throw invalid('frame_count 和 frame_duration_ms 仅用于 GIF。')
  }
  integer(input.frame_count, 2, 16, 1, 'frame_count')
  integer(input.frame_duration_ms, 20, 655350, 10, 'frame_duration_ms')
  if (mode === 'edit') {
    if (!Array.isArray(input.images) || input.images.length < 1 || input.images.length > 10) {
      throw invalid('图片编辑需要 1–10 张静态参考图。')
    }
    input.images.forEach((image, index) => checkReference(image, '参考图 ' + (index + 1)))
    if (input.mask !== undefined) checkReference(input.mask, '遮罩')
  }
  return { ...input, model: model.id, prompt, response_format: input.response_format ?? 'url' }
}

function responseError(response, payload, key) {
  const detail = payload?.error?.message ?? payload?.message
  const safeDetail = typeof detail === 'string' ? detail.replaceAll(key, '[redacted]').slice(0, 300) : ''
  return new ImageServiceError(
    'provider_error',
    '图片网关请求失败（HTTP ' + response.status + '）' + (safeDetail ? '：' + safeDetail : '。'),
    response.status,
  )
}

function validResult(value) {
  return Array.isArray(value?.data) && value.data.length > 0 && value.data.every(
    item => (typeof item?.url === 'string' && httpsImageUrl(item.url))
      || (typeof item?.b64_json === 'string' && item.b64_json.length > 0),
  )
}

export function createImageService({
  resolveKey, fetch: request = globalThis.fetch, timeoutMs = 240_000, defaultModel = 'gpt-image-2',
} = {}) {
  if (!modelById.has(defaultModel)) throw new Error('Invalid default APII image model.')
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) throw new Error('Invalid APII image request timeout.')
  if (typeof resolveKey !== 'function') throw new Error('An APII credential resolver is required.')

  async function call(path, method, body, options = {}) {
    options.signal?.throwIfAborted()
    const key = await resolveKey()
    if (typeof key !== 'string' || !key.trim()) {
      throw new ImageServiceError('not_configured', '尚未在 Harness 中配置 APII_IMAGE_API_KEY。', 503)
    }
    const headers = { Authorization: 'Bearer ' + key.trim() }
    if (body) headers['Content-Type'] = 'application/json'
    if (body?.stream) headers.Accept = 'text/event-stream, application/json'
    if (method === 'POST' && options.idempotencyKey !== undefined) {
      if (!/^[a-zA-Z0-9_.:-]{1,128}$/.test(options.idempotencyKey)) throw invalid('Idempotency-Key 格式无效。')
      headers['Idempotency-Key'] = options.idempotencyKey
    }
    const deadline = AbortSignal.timeout(timeoutMs)
    const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline
    try {
      const response = await request(new URL(path, API), {
        method, headers, signal, redirect: 'error',
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
      if (response.ok && body?.stream && response.headers.get('content-type')?.includes('text/event-stream') && response.body) {
        return { stream: true, contentType: response.headers.get('content-type'), body: response.body }
      }
      const payload = await response.json().catch(() => undefined)
      signal.throwIfAborted()
      if (!response.ok) throw responseError(response, payload, key.trim())
      if (!payload || typeof payload !== 'object') {
        throw new ImageServiceError('invalid_response', '图片网关返回了无法读取的结果。', 502)
      }
      return payload
    } catch (error) {
      if (options.signal?.aborted) throw options.signal.reason
      if (deadline.aborted) throw new ImageServiceError('timeout', '等待图片网关超时，请检查任务状态。', 504)
      if (error instanceof ImageServiceError) throw error
      throw new ImageServiceError('unreachable', '无法连接图片网关。', 502)
    }
  }

  async function submit(mode, input, options) {
    const body = buildRequest(input, mode, defaultModel)
    const path = mode === 'edit' ? '/v1/images/edits' : '/v1/images/generations'
    const result = await call(path, 'POST', body, options)
    if (body.async ? typeof result.task_id === 'string' && result.task_id
      : result.stream === true || validResult(result)) return result
    throw new ImageServiceError('invalid_response', '图片网关没有返回预期的图片或任务 ID。', 502)
  }

  return Object.freeze({
    models,
    defaultModel,
    generate: (input, options) => submit('generate', input, options),
    edit: (input, options) => submit('edit', input, options),
    async task(id, options) {
      if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw invalid('任务 ID 格式无效。')
      const task = await call('/v1/tasks/' + encodeURIComponent(id), 'GET', undefined, options)
      if (task.task_id !== id || typeof task.status !== 'string' || (task.status === 'succeeded' && !validResult(task.result))) {
        throw new ImageServiceError('invalid_response', '图片网关没有返回预期的任务状态。', 502)
      }
      return task
    },
  })
}
