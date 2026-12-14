# Unified Audio / TTS Service — 第 1 阶段

> 本文记录第 1 阶段建立架构时的状态。其中“云端未配置”与旧声音 ID 已是历史描述；当前 Edge TTS 接入见 [EDGE-VOICE-LAB.md](./EDGE-VOICE-LAB.md)。

## 已完成与边界

在现有项目上改造；保留所有页面、导航、设计 tokens 和练习流程。没有接入云端供应商、缓存服务器、账户、录音或评分；没有新增第三方语音包、模型或音频资产。本阶段仍会听到系统备用语音，不承诺正式教材音质。

现状证据见 [VOICE-AUDIT.md](./VOICE-AUDIT.md)。旧实现仅在 components/studio.tsx 的 Practice 内，本次已移除其 SpeechSynthesisUtterance、speechSynthesis、硬编码 en-US/0.85、原生事件处理与直接 cancel。Dashboard/Learn/Mistake Book/Custom Words 原无发声功能，本次没有额外增加。

## 当前调用链

页面 → useAudio → 唯一 audioService → AudioSourceResolver

1. assetRepository.find：查找身份完全匹配、非 stale 且 verified 的固定/缓存音频。
2. 未命中或播放失败 → cloudProvider.generate；本阶段 configured=false，不发网络请求。
3. 云端不可用或失败 → BrowserTtsFallback；只有 auto 策略允许。
4. 所有来源均失败 → 服务返回 error 状态和友好提示，不抛到 React 渲染层。

verified-only 仅允许已确认资产；no-browser-fallback 允许缓存与云端，但绝不调用浏览器。没有允许 UI 直接选择浏览器为第一来源的路径。缓存资产 verified=false 会被拒绝作为正式缓存；未来云生成的未审核资产允许预览，其 verified=false 明确保留，不冒充已确认教材。

## 文件职责

| 文件 | 职责 |
|---|---|
| lib/audio/index.ts | 唯一生产实例与依赖组装 |
| lib/audio/service.ts | speak/stop、单一播放通道、状态、取消、请求竞争处理 |
| lib/audio/resolver.ts | 固定优先级、来源策略、异常降级与诊断轨迹 |
| lib/audio/types.ts | Voice、Request、Asset、adapter contracts、状态与 trace |
| lib/audio/voices.ts | British Female/Male 的逻辑配置与统一默认值 |
| lib/audio/request.ts | 请求校验、规范化、缓存身份、资产匹配验证 |
| lib/audio/adapters/asset-repository.ts | 固定音频/缓存查询接口；当前只返回 null |
| lib/audio/adapters/cloud-provider.ts | 厂商无关云端接口；当前未配置 |
| lib/audio/adapters/media-player.ts | HTMLAudioElement 播放、错误、超时、取消和资源清理 |
| lib/audio/adapters/browser-fallback.ts | 唯一允许使用 Web Speech API 的备用 adapter |
| hooks/use-audio.ts | React 订阅和页面所有权，卸载时取消自己的播放 |
| app/voice-debug/page.tsx + components/voice-debug.tsx | 独立测试入口，不改主导航 |
| tests/audio.test.ts | 来源优先级、身份、错误、取消、原生 adapter 测试 |
| scripts/check-audio-boundary.mjs | 禁止页面/hooks/service 外部出现原生发声调用 |

## 请求与声音配置

页面只提供 text/type 和可选内容提示，默认 voice/locale/speed 全部由服务解析。原练习按钮同时读词和例句，因此保留 sentence 类型；调试页支持纯 word 请求。

```ts
const { speak, stop, state } = useAudio();
void speak({ text: 'comfortable', type: 'word' });
// 高级请求同样走这个接口
void speak({ text: 'read', type: 'word', voiceId: 'british-female-default',
  locale: 'en-GB', accent: 'british', ipa: '/red/',
  context: 'I read it yesterday.', pronunciationVersion: 'v1',
  pronunciationOverride: { alphabet: 'ipa', phoneme: 'red' }, speed: 1 });
```

预留 voice enabled=true 表示该逻辑配置可被选择，provider/model=unconfigured 明确表示还没有正式声音。不会把某个系统音色命名为 British Female/Male。备用只按配置中的语言优先级选 en-GB → English；同语言优先浏览器标记 default，再按名称/URI稳定排序，不使用性别猜测或硬编码系统 voice name。

备用每次读取当前可用列表。为空时不延迟用户点击、不等 voiceschanged，而是保留 locale 提示，让浏览器选择并如实标记 browser-default。后续点击会重新读取列表。Web Speech 不暴露可靠 gender，也不接受本服务的 IPA/context override；因此不会承诺性别、读法覆盖、音质或跨设备一致。

## 缓存身份与资产审核

key 是带 audio:v1 schema 的 JSON tuple，可在未来后端转换为 SHA-256 存储键。组成包含 normalizedText、word/sentence、locale、accent、voiceId、provider、model、speed、pronunciationVersion、IPA、context、pronunciationOverride。不同大小写与标点保留，Unicode/空白规范化。sourcePreference 不改变声学身份。

Asset 保存 text/normalizedText、音频 URL、身份字段、verified、generatedAt、lastUsedAt、cacheStatus、version。匹配同时检查 cacheKey 与元数据，不信任缓存单一键名。speed 是生成速度；已生成媒体按 1×播放，避免重复加速。generatedAt/lastUsedAt 只是数据契约，本阶段不维护云端生命周期或持久缓存。

## Mac / iPhone 与取消

没有操作系统专有路径、模型或必须在线的 Mac。两设备共用服务与 resolver。当前空仓库和未配置云接口同步返回，使首次 browser fallback 保留用户点击手势。未来异步音频遭 autoplay 拒绝时，服务仅保留该请求已解析媒体引用 60 秒，下一次明确点击直接尝试该媒体，不再次等待网络而丢失手势；这不是持久音频缓存。换请求、换来源策略、离页或停止会使其不再使用。

新请求会取消旧请求。异步查询使用 AbortSignal 和超时，迟到结果不能启动播放或覆盖新状态。组件卸载/练习切题会停止；一个组件的清理不能停止另一个组件的新请求。原生播放器有开始/结束超时，停止会释放 handlers、timer 和媒体 src。

## 旧设置与资产

源码没有旧 localStorage/sessionStorage/IndexedDB 语音读写，项目语音文件数量为 0。没有删除音频或用户存储。新配置不读取任何旧键，因此旧手动值不会影响选择。浏览器工具的 read-only evaluate 未暴露 localStorage，未能直接盘点该浏览器实际存储内容；不将源码无读写夸大成所有设备存储为空。

## 下一阶段接入位置（本次未执行）

- 云 TTS：实现 CloudTtsProvider.generate，替换 adapters/cloud-provider.ts；由站点后端调用供应商，返回 AudioAsset。供应商凭据只放服务端。更新 voices.ts 的 provider/model/profile 映射；AudioSourceResolver 与业务页面不需要改变。
- 云缓存/固定音频：实现 AudioAssetRepository.find，替换 adapters/asset-repository.ts；按完整 key 查询元数据、固定音频或云缓存。审核、上传、生成结果写回与 lastUsedAt 更新放后端/adapter，不能让浏览器 UI 写云存储。返回的 URL 交给现有 media-player。
- 在正式接入时验证 provider 对 IPA/context/override 的支持，维护 pronunciationVersion 与审核流程。不能因字段存在就声称已支持多音词字典。

## 验证

- 21 项自动测试通过：缓存优先、审核/身份拒绝、云端失败、fallback 失败、来源限制、autoplay、同步用户手势、取消/迟到结果、缓存唯一性、音色选择、原生 adapter 清理与下次点击重试。
- 所有 11 个原路由和 /voice-debug 可访问；390 CSS px 响应式检查无横向溢出，桌面布局保持原样。
- 浏览器实际点击 Pronunciation/Vocabulary/Listening/Speaking/Review/Exam 均显示统一系统备用状态；调试页实际获得播放 start/end，测试了停止及禁止 fallback 的错误。
- 本机 IAB 运行时没有提供可用英文 voice 列表，显示 browser-default；无法进一步确认具体实际音色名。没有凭播放事件声称已人工听音或已验证音质。
- TypeScript、production build、音频边界检查通过。项目原本没有 ESLint 配置，此阶段未冒充已运行 ESLint；音频边界检查另有明确脚本。
- iPhone 是响应式浏览器验证，不是实体 iPhone Safari 音频硬件测试。下一阶段正式音频接入后仍需真机 autoplay/切后台/网络播放测试。

运行：pnpm test:audio、pnpm typecheck、pnpm check:audio-boundary、pnpm build。
本地入口：http://localhost:3000/voice-debug 。
