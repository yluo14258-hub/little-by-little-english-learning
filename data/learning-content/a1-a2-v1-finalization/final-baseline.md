# A1–A2 Formal Learning Content V1｜最终封版说明

本基线汇总既有 Core Words V1、Phrase Content V1 与 Expression Content V1，不复制或重写教材 Catalog。课程范围为 2481 个 Entry、2688 个 LearningItem 和 2688 组英中示例。

## 完整性与读取
三类 Catalog 通过现有 Content V1 schema 校验；联合 Repository 回归覆盖类型筛选、等级筛选、稳定 ID 读取、Entry/Item/Example 关联和审核状态。这个审计 Repository 只在测试中临时组合，不改变学习页面现有 Repository 范围。

Core Words 的 6 个无 LearningItem Entry 已由既有裁定解释：5 个属于仍未解决的词义候选，`wake` 已明确排除于 V1。不得自动补义项。

## 审核状态
Entry：2448 draft、33 reviewed、0 published。
LearningItem：2650 draft、38 reviewed、0 published。
Example：2666 draft、22 reviewed、0 published。
通过统一结构 QA 不会把 draft 晋升为 reviewed 或 published；正式教材数据与结构完成封版不等于逐条人工审核或正式发布。

## 保留的限制
Core Words 保留 61 个 Britfone 覆盖限制、10 个编辑未决项和 `wake` 的 V1 排除裁定。Phrase 与 Expression 的整体 IPA 缺口、编辑建议 CEFR、未采纳 Tatoeba 候选及来源许可条件均列于配套限制文件。

本版本用于阶段 3.5 的稳定教材数据基线。正式学习页面仍只读取原有发布入口；draft 内容仍须在正式上线前按项目规则审核。
