# Edge British Voice Lab

当前调用链：页面 → `useAudio` → `AudioService` → `AudioSourceResolver` → 已确认音频仓库（当前为空）→ `CloudTtsProvider` → 网站 `/api/audio/edge` → Edge 在线语音 → 临时 MP3。普通学习页在 Edge 失败时仍允许最后使用浏览器系统备用语音；`/voice-lab` 用 `no-browser-fallback`，失败会明确报错，不会混淆声音来源。

使用 `edge-tts.js@2.0.4` 的 Node 实现。选择前检查了包的 Node/TypeScript 类型、动态 `listVoices()`、`Communicate.stream()`、语速参数与 MP3 输出，并从当前环境实际生成英式 MP3。另一个候选包实际合成返回 403；一个较新的包关闭 WebSocket TLS 证书校验，因此均未保留。Edge 的 Read Aloud 在线接口并非本项目拥有的正式商业 TTS 服务，未来可能变更或限流；生产化前应评估可用性与使用条款。当前原型无需 Azure 账号、信用卡或 API Key，也不要求 Mac 本地模型。

声音列表由服务端向 Edge 实时获取并短时缓存 10 分钟，只接受 `en-GB`、Female/Male、普通 Neural 名称。儿童 Maisie、角色/卡通与 HD 等声音被筛除。2026-09-26 的实时返回中，适合本轮试听的是女声 `en-GB-LibbyNeural`、`en-GB-SoniaNeural`，男声 `en-GB-RyanNeural`、`en-GB-ThomasNeural`。列表会随提供方变化；Voice Lab 按当前返回渲染，不假定旧 Azure 候选一定存在。

所有候选使用同样的 14 个单词和 7 个句子。最后两句 `I read English every day.` 与 `I read the report yesterday.` 留给真人核对 read 的两种读法，当前没有发音覆盖。默认速度 1.0×，另有 0.85×、1.15×；pitch 和 volume 保持自然默认。网站仅在用户点播时生成临时 MP3，不上传、不批量生成、不做持久缓存。服务端限制文本长度、声音身份、请求速率、并发、音频大小和超时；切换声音会取消上一个请求并关闭 WebSocket。

第 3 阶段已将 Sonia、Libby、Ryan、Thomas 都列为正式学习声音。Sonia 是首次使用默认值；`lib/audio/preference.ts` 集中保存声音及 1.0× 默认语速到浏览器 localStorage，`usePreferredAudio` 为正式学习页面合并全站偏好与当前练习的明确覆盖。切换声音或默认语速会停止旧播放。Listening 和 Exam 可将当前题设为 0.7×、0.85×、1.0× 或 1.15×，题目选择优先。Voice Lab 仍独立动态列声且禁止浏览器 fallback。未来固定教材音频与云缓存应实现 `lib/audio/adapters/asset-repository.ts` 及服务端写回逻辑，沿用 `request.ts` 的完整身份字段与 verified 契约，不需要改页面调用方式。

验证：`pnpm test:audio`、`pnpm typecheck`、`pnpm build`。真正的语音音质、read 的两种读法和实体 iPhone Safari 需要用户听音或真机验证；自动化只能证明接口成功返回 MP3 和播放状态，不等于已替用户判断发音是否正确。
