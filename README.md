# 高级图片生成

在 Harness 对话中使用 GPT Image 或 Nano Banana 生成、编辑图片，也可以为封面系统等插件提供生图服务。

## 安装

准备 Node.js 24、pnpm 和 DeepSeek Harness Web `0.2.2-rc.1`。在仓库根目录打包，用绝对路径将产物安装到 Web 配置。若使用 Harness 源码版，在 Harness 根目录用 `pnpm dsh` 代替下方的 `dsh`。

```sh
npm pack --ignore-scripts
dsh plugin --profile web add --ignore-scripts "$PWD/dsh-apii-image-local-0.1.4.tgz"
dsh web
```

如果当前 Web 进程未加载新插件，重启 Web 后再打开工作台。

## 配置与使用

1. 在 Harness 私有凭据中设置 `APII_IMAGE_API_KEY`，启用高级图片生成插件。部署配置可通过 `credentialRef` 指定其他凭据名，并设置 `defaultModel` 和 `timeoutMs`。
2. 在对话中要求生成图片，或上传参考图后要求编辑。工具分别为 `image_generate` 和 `image_edit`。如果使用上传的遮罩，将遮罩放在当前消息的最后一张。
3. 异步提交会返回任务 ID。使用 `image_task` 查询任务。支持的 GPT Image 2.6 型号也可以按配置生成 GIF。文案和参考图将交给 APII 图像服务处理。

[index.mjs](index.mjs) 注册 `apiiImage` 服务，[provider.mjs](provider.mjs) 实现服务请求，[client.js](client.js) 渲染对话中的图片结果。[APII 接口文档](https://ai.apii.cn/docs/gpt-image-2)。

## 署名

黄啊码负责此 Harness 插件的打包与维护，微信号为 `ama-huangama`。
