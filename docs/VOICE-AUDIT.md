# Existing Voice Audit — 重构前记录

审计范围：整个应用自有源码、所有路由、组件、lib、hooks/utilities（原项目不存在）、package.json / pnpm-lock.yaml、public 和媒体文件清单；排除 node_modules、构建输出、包缓存和 .git。这些生成目录不是独立产品实现。

## 实际声音来源

唯一实现：`components/studio.tsx`，重构前第 16 行 `Practice.play()`。

```ts
window.speechSynthesis.cancel();
const u = new SpeechSynthesisUtterance(/* 页面对应的英文示例 */);
u.lang = 'en-US';
u.rate = .85;
u.onend = () => setAudio(false);
u.onerror = () => { /* 通用 UI 错误 */ };
window.speechSynthesis.speak(u);
```

单词与句子均由同一 Web Speech API 实时合成。词汇按钮实际朗读的是 `Curious. Stay curious about the world.`，并非词汇录音。发音页面朗读 `Think. I think it is a good idea.`；口语、听力分别朗读各自固定示例。

- 未设置 `utterance.voice`；没有 getVoices() 或 voice name/ID。默认音色由浏览器/系统根据 en-US 选择。
- 因而可以确认来源是浏览器系统 TTS，不能从旧代码确认具体 voice name、操作系统合成器内部选择或音色质量。也不能把未记录的 voice 事后认定为某个指定 macOS/Safari 声音。
- Mac/iPhone 共用旧代码，但系统可用音色及默认选择可能不同；以前没有一致音色保证。0.85 是硬编码语速，不是质量设置。
- 老态、沙哑、含糊是用户的听感报告；代码能证明来源，不能证明具体声学原因。此阶段不承诺换成高品质正式声音。

## 路由覆盖

| 页面 | 原语音实现 |
|---|---|
| Dashboard、Learn | 无发声；只有导航链接 |
| Pronunciation | Practice 直接调用系统 TTS |
| Vocabulary & Spelling | Practice 直接调用系统 TTS |
| Listening | Practice 直接调用系统 TTS；CSS 波形只是动画，不是音频 |
| Speaking | Practice 直接调用系统 TTS；口语反馈是 UI mock，不录音 |
| Review | 同一个 Practice 词汇分支 |
| Exam | 开始后复用 Practice 词汇分支 |
| Mistake Book | 无发声；链接到专项练习 |
| Custom Words | 原本没有朗读入口，不为本次架构改造扩展学习功能 |

## 全项目检索结果

- Web Speech API：仅上述一个组件；停止/卸载清理也在其中。无重复 helper、service、hook 或 pronunciation utility。
- HTML audio / new Audio / AudioContext：0；语音 API route：0。
- mp3/wav/m4a/ogg/aac/flac/webm/mp4 产品资产：0；public 为空。无资产可迁移或删除。
- 第三方 TTS npm 包：0。依赖只有 Next/React、Lucide、DM Sans 与 TypeScript 类型工具。
- localStorage / sessionStorage / IndexedDB 读写：0。无旧 voice/gender/rate 键名、迁移逻辑或缓存实现。没有依据删除任何用户存储；新实现也不读取旧键，因此任何外部/手工写入值不会影响 voice selection。
- 硬编码内容：四组示例文本 + en-US + 0.85。没有硬编码音色名称。

## 改造边界

先完成本记录，再实现统一服务。移除组件内所有浏览器语音创建、选择、播放、停止和错误处理；保留浏览器能力但仅作为最后 fallback adapter。原 UI、课程、设计系统、导航不重做。不接云服务、不生成或下载正式音频、不创建持久缓存。
