# Little by Little

英语学习 Web App。Next.js App Router + TypeScript。主学习流程仍使用模拟数据；语音系统通过现有 AudioService 接入 Edge TTS 原型 provider。

## 启动

安装 Node.js 20.9+ 与 pnpm，然后：

```sh
pnpm install
pnpm dev
```

访问 http://localhost:3000 。生产构建：`pnpm build`。

## 页面

`/` 首页；`/learn` 学习路线；`/pronunciation` 发音；`/vocabulary` 词汇与拼写；`/listening` 听力；`/speaking` 口语；`/review` 复习；`/mistakes` 错题；`/progress` 成长；`/exam` 测验；`/custom-words` 自定义词库。

## 边界

所有课程、积分、等级、学习记录都是模拟数据。练习循环使用示例题，口语反馈不会访问麦克风或提供真实评分。词库添加仅保留在当前页面状态，刷新或离开后重置。无数据库、账户、云同步或真实考试逻辑。

设计 tokens、组件交互与响应式约定见 DESIGN.md。产品范围见 PRODUCT.md。

## 统一语音系统（第 3 阶段）

全站正式学习页均通过 `useAudio → audioService` 朗读。来源顺序为已确认音频仓库（当前为空）→ Edge TTS → 浏览器备用。网站顶部的 British English Voices 入口统一设置 Sonia、Libby、Ryan、Thomas 和默认语速，第一次使用默认 Sonia · 1.0×；设置保存在浏览器本地。听力与考试题的指定语速优先于全站默认语速。自定义词和例句按需生成临时音频。

Voice Debug 测试入口：http://localhost:3000/voice-debug 。

- [重构前来源审计](docs/VOICE-AUDIT.md)
- [架构、接口与验证记录](docs/AUDIO-SYSTEM.md)
- `pnpm test:audio`：语音服务测试及原生调用边界检查
- `pnpm typecheck`：类型检查
- `pnpm check:audio-boundary`：单独运行原生调用边界检查

## British Voice Lab（语音改造第 2 阶段）

试听入口：[http://localhost:3000/voice-lab](http://localhost:3000/voice-lab)。页面实时读取 Edge 的英式声音列表，筛除儿童/角色声音；所有候选共用测试词、句子和语速。Edge 失败时不会用浏览器朗读伪装结果。全站默认 Sonia，其余三个声音保留并可随时切换。

当前无需 Azure 资源、账号、信用卡或 API Key；只需运行网站服务端。实现和验证边界见 [Edge Voice Lab 说明](docs/EDGE-VOICE-LAB.md)。没有永久云音频缓存。
