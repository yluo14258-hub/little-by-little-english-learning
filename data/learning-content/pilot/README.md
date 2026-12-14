# A1/A2 真实数据 Pilot

`source-manifest.json` 固定来源、版本、取得日期、原始文件 SHA-256、官方地址、许可和署名信息。NGSL 两份 1.2 文件由用户提供；官网没有供这些具体字节独立比对的 checksum，此限制记录在 manifest。`golden-plan.json` 保存项目自有的 33 个词条与 40 个义项 ID；38 条已审核，另 2 条因义项证据不足保留草稿，原因见 `editorial-review.json`。全部仍未发布。`golden-catalog.json` 是 `golden-import-input.json` 通过现有 Import Pipeline 生成并验证的 Pilot 产物。所选原始行和句子链接保留在本目录的小文件中，供重建 Source Evidence；不提交大型原始导出文件。

完整原始数据放在被 Git 忽略的 `source-cache/`，按 `dry-run-input.json` 中的路径及 SHA-256 校验。CEFR-J 官方 XLSX 的 `ALL` 工作表可用 `scripts/extract-cefr-j-wordlist.py` 转成 CSV；`scripts/extract-pilot-source-rows.py`、`scripts/extract-pilot-frequency-rows.py` 和 `scripts/extract-tatoeba-pilot.py` 可从固定原始文件重建筛选结果。先执行 `pnpm exec tsc -p tsconfig.content-tests.json`，再执行 `node /tmp/english-content-tests/scripts/dry-run-learning-content.js data/learning-content/pilot/dry-run-input.json` 重现 `dry-run-report.json`。Golden 的筛选文件与生成结果由内容测试校验哈希和一致性。

Dry Run 只统计 CEFR-J A1/A2 的元数据；跨源匹配是归一化字面形式的命中，不等于义项已对齐。斜线分隔变体、多词性同形词和例句义项都需要人工复核。报告中的多词性比例以唯一 headword 为分母，其余普通匹配率以候选记录为分母。NGSL/NGSL-Spoken 只提供排序证据，不能决定词条或义项 ID。`pilot-log2-v1` 是临时排序算法，并非正式课程顺序。Britfone 保留全部原始 IPA；仅 read、can、schedule 的变体附有已审核的用途说明，未验证转换前不生成展示 IPA，也不拼接短语读音。Tatoeba 原文候选仍保留：英文被项目改写的例句使用项目来源，只有中文改写的例句带项目译文标记，原始 Sentence / Translation ID 在来源证据中可追溯。NGSL-Spoken 原始第 407 行排名是 `#N/A`，作为来源异常记录，没有推断排名。
