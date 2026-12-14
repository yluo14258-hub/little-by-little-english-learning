# H2 元数据精修记录

本阶段没有增加或删除 Phrase List V1 词组，也没有改变 250 个课程位置或 Entry ID。原 6 个 Golden 内容保持原审核状态。

| 词组 | H1 原教学用途或分类 | H2 修正 | 原因 |
| --- | --- | --- | --- |
| look at | 看向 | 看；看着（某人或某物） | 明确后接观看对象，避免与 look towards 混淆。 |
| first name | 名字 | 名（不包括姓） | 表格填写时须与姓区分。 |
| be late for | 做某事迟到 | ……迟到 | for 后接学校、工作、会议等迟到目标。 |
| out of order | adverbial；设备故障 | collocation；（设备）坏了；无法使用 | 它在 “The lift is out of order.” 中作设备状态的固定表语，不作一般状语。复用现有固定搭配类，没有增设分类。 |

另复核了 `in person` 的本人亲自用法、`in case of` 后接名词的条件结构、`as well as` 的并列连接、`on the left` / `on the right` 的不同方位，以及 `in the morning` 作为时间搭配样板。这些词组的课程 ID 和顺序未改；`in case of`、`as well as` 的 A2 仍是项目编辑建议，不冒充权威 CEFR-J 证明。

`make up` 沿用预留的 `ent_make-up-verb-phrase`，与核心单词 `make-up` 的 `ent_make-up` 不混淆。H1 的 36 个潜在多义词组已逐个裁定，细节见 `sense-adjudications.tsv`。本阶段没有改动 Core Words V1、学习页面或音频系统。

## V1 最终质量收口

本轮逐条对照 272 个 LearningItem 的词组、教学义项、英文例句和中文例句；单独复核 22 组双义项的语法和例句，并保留其余 14 组单义项裁定。未增删词组、义项或例句，250 个课程位置及全部稳定 ID 不变。下表只列实际改动；未列出的正文保持原样。

| 词组 / LearningItem ID | 原内容 | 修改后 | 原因 |
| --- | --- | --- | --- |
| take a shower / `itm_take-a-shower-main` | 释义“洗淋浴”；译文“我睡前洗淋浴。” | 释义“淋浴；洗澡（淋浴）”；译文“我睡前会冲个澡。” | 大陆中文表达更自然；英文原句不变。 |
| there is / `itm_there-is-main` | 释义“有；存在（单数）” | 释义“有；存在” | 原括注会误导学习者，以为不可数名词不能跟在 there is 后。英文原句不变。 |
| first name / `itm_first-name-main` | 译文“请在这个框里填写你的名，不要填姓。” | 译文“请在这个框里填写你的名。” | 删除英文原句没有的命令；释义“名（不包括姓）”保留。 |
| in person / `itm_in-person-main` | 译文“你需要本人亲自签这张表。” | 译文“你需要亲自签这张表。” | 删除重复措辞；英文原句不变。 |
| for example / `itm_for-example-main` | “You can eat fruit, for example, an apple.”／“你可以吃水果，比如苹果。” | “I eat fruit every day. For example, I often have an apple.”／“我每天都吃水果。例如，我经常吃一个苹果。” | 原句连接生硬；新例句用两句完整的 A1–A2 语言展示举例功能。 |
| at first / `itm_at-first-main` | 译文“起初，我没听懂这个问题。” | 译文“起初，我不明白这个问题。” | 英文只说 did not understand，未表明是听觉理解；译文删去无依据的“听”。 |
| up to / `itm_up-to-maximum` | “The ticket costs up to ten pounds.”／“这张票最多十英镑。” | “Tickets can cost up to ten pounds.”／“票价最高可达十英镑。” | 固定一张票的价格不适合呈现价格上限；复数和 can 表达可变票价。 |

用法说明同样沿用已有 `item-usage.json`，不改核心 Content V1 schema：

| 词组 / LearningItem ID | 原说明 | 修改后说明 | 原因 |
| --- | --- | --- | --- |
| there is / `itm_there-is-main` | 作为固定语法结构整体学习，结合例句掌握后续成分。 | 后接单数可数名词或不可数名词，表示某处有某物。 | 明确 there is 的真实适用范围。 |
| look forward to / `itm_look-forward-to-main` | to 是介词，后接名词或动名词。 | to 是介词，后接名词或动词-ing 形式，不直接接动词原形。 | 明确结构；原正确例句不变。 |
| take off / `itm_take-off-clothing` | 把鞋或衣物从身上脱下。 | 脱下衣物；可分离，代词作宾语时用 take them off。 | 防止代词宾语位置错误。 |
| take off / `itm_take-off-aircraft` | 飞机离开地面起飞。 | 飞机离开地面起飞；此义不接宾语。 | 区分衣物义与飞机义的句法。 |
| pick up / `itm_pick-up-lift` | 从地上或低处拿起物品。 | 拿起物品；可分离，代词作宾语时用 pick it up。 | 明确宾语位置，避免原说明把来源位置说得过窄。 |
| pick up / `itm_pick-up-collect-person` | 到约定地点接某人。 | 到约定地点接某人；代词作宾语时用 pick them up。 | 明确代词宾语位置。 |
| make up / `itm_make-up-verb-phrase-invent` | 编造并非真实的故事。 | 编造故事；可分离，代词作宾语时用 make it up。 | 区分编造义的及物用法。 |
| make up / `itm_make-up-verb-phrase-reconcile` | 争吵后重新和好。 | 争吵后和好；此义通常不接宾语。 | 区分和好义的不及物用法。 |
| work out / `itm_work-out-solve` | 通过思考算出答案或解决问题。 | 算出答案；可分离，代词作宾语时用 work it out。 | 明确算出义的宾语位置。 |
| work out / `itm_work-out-exercise` | 进行身体锻炼。 | 进行身体锻炼；此义通常不接宾语。 | 区分锻炼义的不及物用法。 |
| take back / `itm_take-back-return-item` | 把购买的商品退回商店。 | 把购买的商品退回商店；代词作宾语时用 take it back。 | 明确退货义的宾语位置。 |
| take back / `itm_take-back-retract` | 收回先前说过的话。 | 收回先前说过的话；代词作宾语时用 take it back。 | 明确收回言语义的宾语位置。 |

`be able to`、`would like to`、`be going to`、`by oneself` 的原有结构说明及例句核对后保留。22 组双义项各有独立 ID、不同中文义项与相应场景例句；未发现需要改变 250／272 冻结范围的证据。6 个 Golden 词组的审核内容、例句、来源及许可证信息保持逐字段不变。未发现待解决的明确教学错误。

**验收边界：**固定 50 词组样本已经同步更新，272 个义项完成本轮编辑性核查和自动关联校验；这不等于 244 个新增词组获得逐条人工批准。已记录的人工审核仍仅为 6 个 Golden，另外 244 个保持 `draft`，见 `review-queue.json`。这 244 个词组的 CEFR 是项目编辑建议；新增词组没有经验证的整体 IPA；H1 的 132 个 Tatoeba 表面匹配未作为新例句采纳。没有独立的词组频率验证，单词排名不等于词组频率。
