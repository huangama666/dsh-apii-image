import { createHash } from 'node:crypto'
import { downloadImage } from './download.mjs'
import { ImageServiceError } from './provider.mjs'

const string = { type: 'string' }
const prop = (description, extra = {}) => ({ type: 'string', description, ...extra })
const choice = (description, values) => prop(description, { enum: values })
const imageOptions = {
  prompt: prop('Complete description of the image and any exact in-image text.'),
  aspect_ratio: prop('Aspect ratio, e.g. 3:4. Nano Banana Pro accepts standard ratios only.'),
  size: prop('GPT only: auto or WIDTHxHEIGHT. aspect_ratio overrides size.'),
  quality: choice('GPT only: quality.', ['auto', 'low', 'medium', 'high']),
  image_size: choice('Nano Banana Pro only: output resolution tier.', ['1K', '2K', '4K']),
  output_format: choice('GPT only: use gif with GPT 2.6 for animation.', ['png', 'jpeg', 'webp', 'gif']),
  response_format: choice('Optional provider transport. Async tasks require url.', ['url', 'b64_json']),
  async: { type: 'boolean', description: 'Submit as async and return a task ID. Query it with image_task.' },
  frame_count: { type: 'integer', minimum: 2, maximum: 16, description: 'GIF only.' },
  frame_duration_ms: { type: 'integer', minimum: 20, maximum: 655350, multipleOf: 10, description: 'GIF only.' },
}

const imageOutput = {
  type: 'object',
  properties: {
    message: string,
    taskId: string,
    status: string,
    images: { type: 'array', items: {
      type: 'object',
      properties: {
        ref: {
          type: 'object',
          properties: {
            attachmentId: string, mediaType: string, name: string, bytes: { type: 'integer' },
            width: { type: 'integer' }, height: { type: 'integer' },
            originalDimensions: { type: 'object', properties: {
              width: { type: 'integer' }, height: { type: 'integer' },
            }, required: ['width', 'height'], additionalProperties: false },
          },
          required: ['attachmentId', 'mediaType', 'bytes', 'width', 'height'],
          additionalProperties: false,
        },
        url: string,
        file: {
          type: 'object',
          properties: { attachmentId: string, name: string, bytes: { type: 'integer' } },
          required: ['attachmentId', 'name', 'bytes'], additionalProperties: false,
        },
      },
      additionalProperties: false,
    } },
  },
  required: ['message'],
  additionalProperties: false,
}

function imageMediaType(data) {
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg'
  if (data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (['GIF87a', 'GIF89a'].includes(data.toString('ascii', 0, 6))) return 'image/gif'
  throw new Error('Unrecognized image format.')
}

function latestUploads(exec) {
  const session = exec.agent?.session
  if (!session) return []
  for (let seq = session.seq - 1; seq >= 0; seq--) {
    const event = session.eventAt(seq)
    if (event?.type === 'turn/start') break
    if (event?.type === 'user/message' && event.data.source?.kind === 'user') {
      return event.data.content.flatMap(part => part.type === 'image' && part.attachment ? [part.attachment] : [])
    }
  }
  return []
}

async function attachmentsAsInputs(attachments, refs, signal) {
  const output = []
  for (const ref of refs) {
    const image = await attachments.readImage(ref, signal)
    output.push('data:' + image.ref.mediaType + ';base64,' + Buffer.from(image.data).toString('base64'))
  }
  return output
}

async function projectImages(result, attachments, signal, trustedProxyHosts, logPreviewError) {
  const images = []
  for (const item of result.data) {
    const url = typeof item.url === 'string' ? item.url : undefined
    try {
      const data = typeof item.b64_json === 'string'
        ? Buffer.from(item.b64_json, 'base64') : await downloadImage(url, signal, trustedProxyHosts)
      signal?.throwIfAborted()
      const mediaType = imageMediaType(data)
      if (mediaType === 'image/gif') {
        const file = await attachments.saveFile({ data, name: 'apii-animation.gif' })
        // Harness's normal image attachments keep only a still of animated GIFs.
        const ref = await attachments.saveImage({ data, mediaType, name: file.name }).catch(() => undefined)
        images.push({ file, ...(ref && { ref }), ...(url && { url }) })
      } else {
        const ref = await attachments.saveImage({ data, mediaType, name: 'apii-image.' + mediaType.split('/')[1] })
        images.push({ ref, ...(url && { url }) })
      }
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      if (!url) throw new ImageServiceError('attachment_error', '图片已生成，但 Harness 无法存储网关返回的图片。', 502)
      logPreviewError(error)
      images.push({ url })
    }
  }
  return images
}

function render(_args, value) {
  return [
    { type: 'text', text: [
      value.message,
      ...(value.taskId ? ['任务 ID：' + value.taskId] : []),
      ...(value.images ?? []).flatMap(image => [
        ...(image.url ? ['原图：' + image.url] : []),
        ...(image.file ? ['动画已保存为 ' + image.file.name + '。'] : []),
      ]),
    ].join('\n') },
    ...(value.images ?? []).flatMap(image => [
      ...(image.ref ? [{ type: 'image', attachment: image.ref }] : []),
      ...(image.file ? [{ type: 'file', attachment: image.file }] : []),
    ]),
  ]
}

function formatTaskFailure(task) {
  const message = task.error?.message
  return typeof message === 'string' && message
    ? '图片任务失败：' + message.replace(/sk-[a-z0-9-]{16,}/gi, '[redacted]').slice(0, 228)
    : '图片任务失败。'
}

export function buildTools(service, attachments, trustedProxyHosts = [], logPreviewError = () => {}) {
  const model = choice('Exact provider model ID. Omit to use ' + service.defaultModel + '.', service.models.map(row => row.id))
  const presentationMeta = (_, value) => {
    const images = (value.images ?? []).filter(image => image.url)
    return { urls: images.map(image => image.url), previewUrls: images.filter(image =>
      !image.ref && trustedProxyHosts.includes(new URL(image.url).hostname)).map(image => image.url) }
  }
  const submission = (mode) => ({
    name: mode === 'edit' ? 'image_edit' : 'image_generate',
    description: mode === 'edit'
      ? 'Edit one or more images or inpaint with a mask using APII. Uses images attached to the current turn unless explicit HTTPS images are given. Call only when the user requests an edit.'
      : 'Generate an image or GIF with the APII GPT Image or Nano Banana series. Call when the user asks to create an image. For animation choose GPT 2.6 and output_format gif.',
    parameters: {
      type: 'object',
      required: ['prompt'],
      additionalProperties: false,
      properties: {
        ...imageOptions, model,
        ...(mode === 'edit' ? {
          images: { type: 'array', items: prop('Public HTTPS image URL.'), minItems: 1, maxItems: 10, description: 'Usually omit to use current-turn image attachments.' },
          mask: prop('Public HTTPS mask. Alternatively set mask_from_attachment.'),
          mask_from_attachment: { type: 'boolean', description: 'Use the last uploaded image of this turn as mask. At least one reference image is also required.' },
        } : {}),
      },
    },
    timeoutMs: 260_000,
    output: { schema: imageOutput, render, presentationMeta },
    async execute(args, exec) {
      const { images, mask_from_attachment: useMask, ...input } = args
      if (mode === 'edit') {
        const uploads = latestUploads(exec)
        if (useMask && input.mask) throw new Error('请选择一种遮罩来源。')
        if (useMask) {
          const mask = uploads.pop()
          if (!mask) throw new Error('请上传局部重绘遮罩。')
          const [encodedMask] = await attachmentsAsInputs(attachments, [mask], exec.signal)
          input.mask = encodedMask
        }
        if (images?.some(url => !/^https:\/\//i.test(url))) throw new Error('对话工具仅接受 HTTPS 链接或当前回合的图片附件。')
        input.images = images ?? await attachmentsAsInputs(attachments, uploads, exec.signal)
      }
      input.response_format ??= input.async || input.output_format === 'gif' ? 'url' : 'b64_json'
      const idempotencyKey = exec.callId ? createHash('sha256').update(String(exec.agent?.session?.id) + ':' + exec.callId).digest('hex') : undefined
      const result = await service[mode](input, { signal: exec.signal, idempotencyKey })
      if (result.task_id) return { message: '图片任务已提交。', taskId: result.task_id, status: result.status }
      const generated = await projectImages(result, attachments, exec.signal, trustedProxyHosts, logPreviewError)
      return { message: mode === 'edit' ? '图片编辑完成。' : '图片生成完成。', images: generated }
    },
  })

  return [submission('generate'), submission('edit'), {
    name: 'image_task',
    description: 'Check an APII asynchronous image generation or editing task by task ID. A successful task returns the original link and an image preview, if available.',
    parameters: { type: 'object', additionalProperties: false, properties: { task_id: prop('Task ID returned on submission.') }, required: ['task_id'] },
    output: { schema: imageOutput, render, presentationMeta },
    async execute({ task_id: id }, exec) {
      const result = await service.task(id, { signal: exec.signal })
      const base = { taskId: id, status: result.status }
      if (result.status === 'succeeded') return {
        ...base, message: '图片任务完成。', images: await projectImages(result.result, attachments, exec.signal, trustedProxyHosts, logPreviewError),
      }
      if (result.status === 'failed') return { ...base, message: formatTaskFailure(result) }
      return { ...base, message: '图片任务状态：' + result.status }
    },
  }]
}
