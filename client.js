window.__ModuleLoader__.load({
  id: 'dsh-apii-image-local',
  factory(require) {
    const { createElement: h, useEffect, useState } = require('react')
    const names = ['image_generate', 'image_edit', 'image_task']
    const locale = 'apii-image-local'
    const dict = {
      zh: { generate: '生成图片', edit: '编辑图片', task: '查询生图任务', waiting: '处理中…', original: '打开原图', preview: '生成结果', failed: '图片预览无法加载' },
      en: { generate: 'Generate image', edit: 'Edit image', task: 'Check image task', waiting: 'Working…', original: 'Open original', preview: 'Generated image', failed: 'Image preview unavailable' },
    }

    function Preview({ attachment, loadImage, t }) {
      const [url, setUrl] = useState(() => loadImage.peek?.(attachment))
      const [failed, setFailed] = useState(false)
      useEffect(() => {
        if (url) return
        let active = true
        loadImage(attachment).then(next => { if (active) setUrl(next) }, () => { if (active) setFailed(true) })
        return () => { active = false }
      }, [attachment, loadImage, url])
      if (failed) return h('span', null, t('failed'))
      if (!url) return h('span', null, t('waiting'))
      return h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' },
        h('img', {
          src: url, alt: t('preview'), onError: () => setFailed(true),
          style: { maxWidth: 'min(100%, 360px)', maxHeight: 420, objectFit: 'contain', borderRadius: 8, display: 'block' },
        }),
      )
    }

    function ImageToolView({ phase, toolName, block, loadImage, t }) {
      const action = { image_generate: 'generate', image_edit: 'edit', image_task: 'task' }[toolName]
      const content = phase === 'result' && Array.isArray(block.content) ? block.content : []
      const attachments = content.filter(part => part.type === 'image' && part.attachment)
      const urls = Array.isArray(block?.meta?.urls)
        ? block.meta.urls.filter(url => typeof url === 'string' && /^https:\/\//i.test(url)) : []
      const previewUrls = Array.isArray(block?.meta?.previewUrls)
        ? block.meta.previewUrls.filter(url => urls.includes(url)) : []
      const detail = content.filter(part => part.type === 'text').map(part =>
        part.text.split('\n').filter(line => !line.startsWith('原图：')).join('\n')).join('\n')
      return h('section', {
        'aria-label': t(action),
        style: {
          border: 0, borderRadius: 8,
          padding: '12px 0', display: 'grid', gap: 12, minWidth: 0,
          fontSize: 14, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
        },
      },
      h('strong', null, t(action)),
      h('span', { role: block?.isError ? 'alert' : 'status' }, phase !== 'result' ? t('waiting') : detail),
      attachments.map((part, index) => h(Preview, {
        key: part.attachment.attachmentId + ':' + index, attachment: part.attachment, loadImage, t,
      })),
      previewUrls.map(url => h('a', { key: url, href: url, target: '_blank', rel: 'noopener noreferrer' },
        h('img', {
          src: url, alt: t('preview'), referrerPolicy: 'no-referrer',
          style: { maxWidth: 'min(100%, 360px)', maxHeight: 420, objectFit: 'contain', borderRadius: 8, display: 'block' },
        }))),
      urls.map((url, index) => h('a', { key: index, href: url, target: '_blank', rel: 'noopener noreferrer' }, t('original'))))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(locale, dict))
        for (const key of names) {
          ctx.effect(() => ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
            name: 'tool.call.toolview', key, locale,
          }, ImageToolView)))
        }
      },
    }
  },
})
