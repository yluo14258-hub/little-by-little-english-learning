# A1–A2 Everyday Expressions List V1

本目录只冻结 **150 个独立日常表达的名单、稳定 Entry ID 与课程顺序**，不生产 LearningItem、正式中文释义、教学例句、IPA 或音频，也不把新表达发布到现有学习页面。`expression-list-v1.json` 是筛选结果，不是 Content V1 Catalog；149 个新 `ent_expr-` ID 仅为以后制作内容预留。Golden 的 `Good morning.` 复用现有 `ent_good-morning`，不复制已审核内容。

`candidate-review.tsv` 保存 180 条候选及逐条筛选理由。5 条仅属于标点或普通缩写的等价变体被合并，得到 175 条去重后候选；其中 150 条入选，25 条因近重复、普通例句、词组重叠、不自然或难度/语域不合适而排除。`candidate-audit.json` 保留全部 30 条被排除或合并的具体理由。`Can you help me?` 与 `Could you help me, please?` 都保留：两者基本意图相同，但礼貌程度和使用对象有实际差异。单纯标点、缩写、名词替换不额外计数。

前 20 个课程位置优先覆盖见面、礼貌、听不懂时求助及即时生活需求；随后按购物、餐饮、交通、住宿、时间安排、意见和基础工作交流展开。课程顺序在候选文件的 `frozenOrder` 中固定。`sample-review.md` 用 20 个必检表达及 20 个全程等距位置构成可复现的 40 条验收样本，覆盖所有 10 个场景和前、中、后段。

## 来源与审核边界

- 仅 Golden 的 `good morning` 在当前已提交的 CEFR-J 1.6 来源中有表达级 A1 证据；其 Entry ID 和已有 reviewed 状态不变。其余 149 条的 A1/A2 等级是项目编辑建议，**不是独立权威分级**。
- 7 个入选表达与现有 Tatoeba 2026-09-26 候选池中的整句完全匹配。名单只保留句子 ID 与 `unreviewed-exact-utterance-occurrence-only` 范围说明，不复制句子文本或把出现记录当作频率、分级、义项审核或可直接采用的正式教材。
- 项目没有可信的独立表达频率排名；不能从 NGSL 单词排名推导句子频率。名单中的“高频、实用”是面向日常任务的编辑选择，不是量化频率声明。
- 150 条已完成项目编辑筛选，**整份名单仍待用户人工验收**。Golden 已审核的是原有内容，不等于这份新课程名单已获用户批准。`usageSummaryZh` 是筛选用途说明，不是正式中文教学释义。
- 标准书写保留问号、缩写和词序；规范化只统一大小写、空格及不改变意义的句末句号/感叹号，问句标记及缩写本身保留。新 ID 使用 `ent_expr-` 命名空间，避免与核心词和词组已有 ID 混淆。

已有来源版本和许可信息见 [`../pilot/source-manifest.json`](../pilot/source-manifest.json)。`python3 scripts/finalize-expression-list.py --check` 可逐字节校验名单、候选审计、QA 与固定样本。没有新增依赖、Repository 入口、学习页面或音频逻辑。
