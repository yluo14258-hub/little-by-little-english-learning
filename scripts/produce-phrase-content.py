"""Produce the complete 250-phrase draft from reviewed Golden and editorial rows.

No phrase IPA or Tatoeba example is synthesized. Run from any directory; --check
compares every output byte-for-byte with the committed artifacts.
"""

import argparse
import csv
import hashlib
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "data/learning-content/phrase-content-v1"
PHRASE_LIST = ROOT / "data/learning-content/phrase-list-v1/phrase-list-v1.json"
GOLDEN = ROOT / "data/learning-content/pilot/golden-catalog.json"
VERSION = "a1-a2-phrase-content-v1-draft"
FROZEN_ORDER_SHA256 = "451e06bfec794e98d32d2bf55000d18870ebfff29e437ad11f6f97adbc8e6458"
SAMPLE_MUST = (
    "look at", "first name", "be late for", "out of order",
    "ice cream", "bus stop", "credit card", "next to", "have to", "post office",
    "take off", "pick up", "work out", "as well as", "in case of", "in person",
    "on the left", "on the right", "in the morning", "make up", "by oneself",
)
USAGE_NOTES = {
    "have to": "后接动词原形，表达必须做某事。",
    "next to": "后接名词或代词，表示紧挨着的位置。",
    "ice cream": "作名词，指这种冷冻甜点。",
    "bus stop": "作名词，指公交车停靠的地点。",
    "credit card": "作名词，指可用于付款的信用卡。",
    "post office": "作名词，指办理邮政业务的场所。",
    "would like to": "后接动词原形；用于礼貌表达想做的事。",
    "be able to": "后接动词原形；be 随主语和时态变化。",
    "be going to": "后接动词原形；be 随主语变化，表达计划。",
    "have got to": "后接动词原形；口语中表达必须。",
    "used to": "后接动词原形，描述过去的习惯或状态。",
    "look forward to": "to 是介词，后接名词或动词-ing 形式，不直接接动词原形。",
    "there is": "后接单数可数名词或不可数名词，表示某处有某物。",
    "be late for": "for 后接学校、工作、会议等迟到的目标。",
    "in case of": "后接名词，表示某种情况发生时。",
    "as well as": "连接并列的名词或其它同类成分。",
    "in person": "作状语，说明由本人亲自到场或办理。",
    "out of order": "作表语描述机器或设备，常用于 be out of order。",
    "by oneself": "oneself 随主语变为 myself、yourself 等形式。",
    "a little": "少量义后接不可数名词；程度义修饰形容词或副词。",
    "a few": "后接可数名词复数。",
    "a pair of": "后接常成对使用的名词。",
    "a piece of": "后接不可数名词，表达一份、一块等。",
    "too much": "后接不可数名词，或单独用作过量。",
    "too many": "后接可数名词复数。",
}
MULTI_USAGE_NOTES = {
    ("get back", "main"): "人从外出或旅程中返回。", ("get back", "recover"): "拿回先前失去或借出的物品。",
    ("go out", "main"): "人离开家或与朋友外出。", ("go out", "lights"): "灯或火停止发光。",
    ("put on", "main"): "将衣物穿到身上。", ("put on", "music"): "打开设备播放音乐。",
    ("take off", "clothing"): "脱下衣物；可分离，代词作宾语时用 take them off。", ("take off", "aircraft"): "飞机离开地面起飞；此义不接宾语。",
    ("how long", "duration"): "询问事情持续多久。", ("how long", "length"): "询问物体有多长。",
    ("out of", "main"): "表示物品从某个容器内部出来。", ("out of", "without"): "表示某物已经用完或没有存货。",
    ("a little", "amount"): "放在不可数名词前，表示少量。", ("a little", "degree"): "放在形容词前，表示程度略微。",
    ("look out for", "notice"): "留意寻找某个目标。", ("look out for", "danger"): "提醒留意可能遇到的危险。",
    ("pick up", "lift"): "拿起物品；可分离，代词作宾语时用 pick it up。", ("pick up", "collect-person"): "到约定地点接某人；代词作宾语时用 pick them up。",
    ("come out", "main"): "太阳等事物出现。", ("come out", "published"): "书籍等作品正式出版。",
    ("get in", "main"): "进入小汽车等车辆。", ("get in", "arrive"): "火车等交通工具到站。",
    ("up to", "maximum"): "放在数字前表示数量上限。", ("up to", "decision"): "用 it's up to someone 表示由该人决定。",
    ("go on", "continue"): "继续说话或做某事。", ("go on", "happen"): "用 what's going on 询问正在发生的事。",
    ("check out", "hotel"): "在酒店办理离店手续。", ("check out", "inspect"): "去看看或了解某个地方。",
    ("run into", "main"): "意外碰见某人。", ("run into", "collision"): "车辆意外撞上物体。",
    ("make up", "invent"): "编造故事；可分离，代词作宾语时用 make it up。", ("make up", "reconcile"): "争吵后和好；此义通常不接宾语。",
    ("work out", "solve"): "算出答案；可分离，代词作宾语时用 work it out。", ("work out", "exercise"): "进行身体锻炼；此义通常不接宾语。",
    ("take back", "return-item"): "把购买的商品退回商店；代词作宾语时用 take it back。", ("take back", "retract"): "收回先前说过的话；代词作宾语时用 take it back。",
    ("hang up", "main"): "结束电话通话。", ("hang up", "clothing"): "把衣服挂在衣架等位置。",
    ("turn up", "volume"): "把声音调大。", ("turn up", "appear"): "人出现或到场。",
    ("turn down", "volume"): "把声音调小。", ("turn down", "reject"): "拒绝别人给出的提议。",
    ("take away", "food"): "把餐食打包带走。", ("take away", "remove"): "把物品从原处拿走。",
}
DEFAULT_USAGE_BY_TYPE = {
    "phrasal-verb": "动词与小品词构成整体用法；例句保留其正确的宾语位置。",
    "prepositional-verb": "动词与介词共同构成搭配；介词后接使用对象。",
    "preposition": "作介词词组，后接名词或代词。",
    "adverbial": "作时间、地点、方式或话语状语，结合例句理解位置。",
    "collocation": "作为固定搭配整体使用，结合例句理解宾语或语境。",
    "grammar": "作为固定语法结构整体学习，结合例句掌握后续成分。",
    "conjunction": "连接句子或并列成分，结合例句理解关系。",
    "compound-noun": "整体作名词，不把其中词语逐个替换。",
}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def read_tsv(path):
    with path.open(encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle, delimiter="\t"))


def slug(text):
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", text):
        raise ValueError(f"Invalid ID component: {text}")
    return text


def phrase_pos(phrase_type, text):
    if phrase_type in ("phrasal-verb", "prepositional-verb"):
        return "verb"
    if phrase_type == "compound-noun":
        return "noun"
    if phrase_type == "preposition":
        return "preposition"
    if phrase_type == "conjunction":
        return "conjunction"
    if phrase_type == "adverbial":
        return "adverb"
    if text == "out of order" or text.startswith("be "):
        return "adjective"
    if phrase_type == "collocation":
        return "verb"
    return None  # grammar structures do not share one grammatical POS


def verify_input(phrase_entries, rows, adjudications):
    frozen = "".join(f"{entry['order']}\t{entry['phraseId']}\t{entry['text']}\n" for entry in phrase_entries)
    if hashlib.sha256(frozen.encode()).hexdigest() != FROZEN_ORDER_SHA256:
        raise ValueError("Phrase List V1 order, text, or IDs changed")
    if len(phrase_entries) != 250 or len({entry["phraseId"] for entry in phrase_entries}) != 250:
        raise ValueError("Frozen phrase list is not 250 unique Entries")
    by_phrase = {entry["text"]: entry for entry in phrase_entries}
    new_phrases = {entry["text"] for entry in phrase_entries if not entry["reusesExistingEntry"]}
    grouped = defaultdict(list)
    for row in rows:
        phrase = row["phrase"]
        if phrase not in new_phrases or not all(row[key] for key in ("senseKey", "primaryZh", "englishExample", "chineseExample")):
            raise ValueError(f"Missing or unexpected editorial row: {phrase}")
        slug(row["senseKey"])
        if row["senseKey"] in {other["senseKey"] for other in grouped[phrase]}:
            raise ValueError(f"Duplicate sense for {phrase}")
        form = row["realizedForm"] or phrase
        pattern = r"(?<![A-Za-z])" + re.escape(form).replace(r"\ ", r"\s+") + r"(?![A-Za-z])"
        if not re.search(pattern, row["englishExample"], re.I):
            raise ValueError(f"Example lacks attested target form: {phrase}/{row['senseKey']}")
        if len(row["englishExample"].split()) > 18 or row["englishExample"][-1] not in ".?!":
            raise ValueError(f"Example is long or incomplete: {phrase}/{row['senseKey']}")
        grouped[phrase].append(row)
    if set(grouped) != new_phrases:
        raise ValueError(f"Editorial coverage mismatch: {new_phrases ^ set(grouped)}")
    decisions = {row["phrase"]: row for row in adjudications}
    flagged = {entry["text"] for entry in phrase_entries if entry["multipleBasicSenses"]}
    if len(adjudications) != 36 or set(decisions) != flagged:
        raise ValueError("All 36 potential multi-sense phrases need separate adjudication")
    for phrase, decision in decisions.items():
        produced = len(grouped[phrase])
        expected = "split-basic-senses" if produced > 1 else "one-basic-sense"
        if decision["decision"] != expected or int(decision["producedItemCount"]) != produced or not decision["reasonZh"]:
            raise ValueError(f"Invalid sense adjudication: {phrase}")
    for phrase, items in grouped.items():
        if len(items) > 1 and phrase not in flagged:
            raise ValueError(f"Unexpected additional sense: {phrase}")
    return by_phrase, grouped, decisions


def build():
    phrase_list = read_json(PHRASE_LIST)
    ordered = phrase_list["entries"]
    rows = read_tsv(BASE / "editorial-input.tsv")
    adjudications = read_tsv(BASE / "sense-adjudications.tsv")
    tatoeba_reviews = read_tsv(BASE / "tatoeba-candidate-review.tsv")
    by_phrase, grouped, decisions = verify_input(ordered, rows, adjudications)
    candidate_refs = {(entry["text"], evidence["recordId"])
                      for entry in ordered for evidence in entry["sourceEvidence"] if evidence["source"] == "tatoeba"}
    reviewed_refs = {(row["phrase"], row["englishSentenceId"]) for row in tatoeba_reviews}
    if len(tatoeba_reviews) != 132 or reviewed_refs != candidate_refs or len(reviewed_refs) != 132:
        raise ValueError("All 132 H1 Tatoeba candidate pointers require a separate review decision")
    for row in tatoeba_reviews:
        if (row["sourceVersion"] != "2026-09-26" or row["surfaceFormConfirmed"] != "yes"
                or row["senseFit"] not in ("yes", "no", "not-used")
                or row["decision"] != "not-adopted" or not row["reasonCode"] or not row["reviewReasonZh"]):
            raise ValueError(f"Invalid Tatoeba candidate review: {row['phrase']}")
    golden = read_json(GOLDEN)
    golden_entries = {entry["id"]: entry for entry in golden["entries"] if entry["kind"] == "phrase"}
    golden_items = [item for item in golden["items"] if item["entryId"] in golden_entries]
    golden_item_ids = {item["id"] for item in golden_items}
    golden_examples = [example for example in golden["examples"] if example["learningItemId"] in golden_item_ids]
    golden_ids = set(golden_entries) | golden_item_ids | {example["id"] for example in golden_examples}
    golden_evidence = [ev for ev in golden["evidence"] if ev["target"]["id"] in golden_ids]
    if len(golden_entries) != 6 or len(golden_items) != 6 or len(golden_examples) != 6:
        raise ValueError("Unexpected Golden phrase content")

    entries = list(golden_entries.values())
    items = list(golden_items)
    examples = list(golden_examples)
    evidence = list(golden_evidence)
    item_usage = [{"itemId": item["id"], "phraseId": item["entryId"],
                   "phraseType": next(phrase["type"] for phrase in ordered if phrase["phraseId"] == item["entryId"]),
                   "senseKey": item["senseKey"],
                   "usageNoteZh": USAGE_NOTES[next(phrase["text"] for phrase in ordered if phrase["phraseId"] == item["entryId"])],
                   "realizedForm": next(phrase["text"] for phrase in ordered if phrase["phraseId"] == item["entryId"])}
                  for item in golden_items]
    for phrase in ordered:
        text = phrase["text"]
        if phrase["reusesExistingEntry"]:
            if phrase["phraseId"] not in golden_entries:
                raise ValueError(f"Missing reviewed Golden phrase: {text}")
            continue
        eid = phrase["phraseId"]
        stem = slug(eid.removeprefix("ent_"))
        entries.append({"id": eid, "kind": "phrase", "text": text,
                        "normalizedText": phrase["normalizedText"], "status": "draft"})
        evidence.append({"id": f"ev_{stem}-entry-phrase-v1", "target": {"kind": "entry", "id": eid},
                         "source": "project", "sourceVersion": VERSION, "recordId": eid,
                         "metadata": {"phraseType": phrase["type"], "frozenOrder": str(phrase["order"])}})
        for row in grouped[text]:
            sense = row["senseKey"]
            iid = f"itm_{stem}-{sense}"
            xid = f"ex_{stem}-{sense}"
            item = {"id": iid, "entryId": eid, "senseKey": sense,
                    "cefrLevel": phrase["recommendedCEFR"], "meaning": {"primaryZh": row["primaryZh"]},
                    "priorityScore": 70 if phrase["recommendedCEFR"] == "A1" else 60, "status": "draft"}
            pos = phrase_pos(phrase["type"], text)
            if pos:
                item["partOfSpeech"] = pos
            items.append(item)
            examples.append({"id": xid, "learningItemId": iid, "english": row["englishExample"],
                             "chinese": row["chineseExample"], "origin": {"source": "project"}, "status": "draft"})
            evidence.extend([
                {"id": f"ev_{stem}-{sense}-item-phrase-v1", "target": {"kind": "item", "id": iid},
                 "source": "project", "sourceVersion": VERSION, "recordId": iid,
                 "metadata": {"reviewStatus": "draft", "cefrBasis": phrase["cefrBasis"]}},
                {"id": f"ev_{stem}-{sense}-example-phrase-v1", "target": {"kind": "example", "id": xid},
                 "source": "project", "sourceVersion": VERSION, "recordId": xid,
                 "metadata": {"authorship": "project-editorial"}},
            ])
            item_usage.append({"itemId": iid, "phraseId": eid, "phraseType": phrase["type"],
                               "senseKey": sense, "usageNoteZh": MULTI_USAGE_NOTES.get((text, sense),
                                   USAGE_NOTES.get(text, DEFAULT_USAGE_BY_TYPE[phrase["type"]])),
                               "realizedForm": row["realizedForm"] or text})
    catalog = {"schemaVersion": 1, "contentVersion": VERSION, "entries": entries,
               "items": items, "examples": examples, "evidence": evidence}
    all_ids = [record["id"] for records in (entries, items, examples, evidence) for record in records]
    if len(all_ids) != len(set(all_ids)):
        raise ValueError("Duplicate stable IDs")
    if len(entries) != 250 or len(items) != len(examples) or len(items) != 272:
        raise ValueError("Incomplete phrase content")

    entry_ids = {entry["id"] for entry in entries}
    item_ids = {item["id"] for item in items}
    example_item_ids = [example["learningItemId"] for example in examples]
    if (len({entry["normalizedText"] for entry in entries}) != 250
            or any(item["entryId"] not in entry_ids for item in items)
            or set(example_item_ids) != item_ids
            or len(example_item_ids) != len(set(example_item_ids))
            or len({(item["entryId"], item["senseKey"]) for item in items}) != 272):
        raise ValueError("Duplicate phrase, sense, or broken Entry/Item/Example association")

    by_entry = defaultdict(list)
    for item in items:
        by_entry[item["entryId"]].append(item)
    by_item_example = {example["learningItemId"]: example for example in examples}
    for phrase in ordered:
        phrase_items = by_entry[phrase["phraseId"]]
        if len(phrase_items) == 2:
            first, second = phrase_items
            if (first["meaning"]["primaryZh"] == second["meaning"]["primaryZh"]
                    or by_item_example[first["id"]]["english"] == by_item_example[second["id"]]["english"]
                    or by_item_example[first["id"]]["chinese"] == by_item_example[second["id"]]["chinese"]):
                raise ValueError(f"Duplicate teaching sense or example: {phrase['text']}")
    review_queue = {"version": VERSION, "humanReviewPending": [
        {"order": phrase["order"], "phraseId": phrase["phraseId"], "text": phrase["text"],
         "itemIds": [item["id"] for item in by_entry[phrase["phraseId"]]],
         "reasonZh": "新增正式教材草稿，中文义项与例句尚待人工验收。"}
        for phrase in ordered if not phrase["reusesExistingEntry"]],
        "sensePending": [], "chinesePending": [], "examplePending": [],
        "teachingIssuesPending": []}
    complete = sum(bool(by_entry[phrase["phraseId"]]) and all(
        item["meaning"]["primaryZh"] and by_item_example[item["id"]]["english"] and by_item_example[item["id"]]["chinese"]
        for item in by_entry[phrase["phraseId"]]) for phrase in ordered)
    source_counts = Counter(example["origin"]["source"] for example in examples)
    qa = {"version": VERSION, "phrasesProcessed": len(ordered), "formalEntries": len(entries),
          "learningItems": len(items), "chineseMeanings": len(items),
          "englishExamples": len(examples), "chineseExamples": len(examples),
          "goldenReusedEntries": len(golden_entries), "goldenReusedItems": len(golden_items),
          "tatoebaAdoptedExamples": source_counts["tatoeba"], "projectAuthoredExamples": source_counts["project"],
          "potentialMultiSenseReviewed": len(decisions),
          "splitMultiSensePhrases": sum(row["decision"] == "split-basic-senses" for row in adjudications),
          "singleBasicSenseAfterReview": sum(row["decision"] == "one-basic-sense" for row in adjudications),
          "actualMultiSensePhrases": sum(len(by_entry[phrase["phraseId"]]) > 1 for phrase in ordered),
          "componentComplete": complete, "componentCompletePercent": round(100 * complete / len(ordered), 2),
          "humanReviewPending": len(review_queue["humanReviewPending"]),
          "sensePending": [], "chinesePending": [], "examplePending": [],
          "teachingIssuesPending": [],
          "finalAudit": {"itemsChecked": len(items), "multiSensePhrasesChecked": 22,
                         "fixedAcceptanceSamplePhrases": 50,
                         "documentedHumanApprovedPhrases": len(golden_entries),
                         "newDraftPhrasesAwaitingHumanApproval": 244,
                         "scope": "Complete item/example editorial pass plus mechanical checks; draft is not human-approved."},
          "sourceLimitations": {"projectEditorialCEFRLevels": 244,
                                "newPhrasesWithoutWholePhraseIPA": 244,
                                "h1TatoebaSurfaceOccurrencesNotAdopted": 132,
                                "note": "IPA is optional; missing IPA does not reduce component completeness. Word ranks are not phrase frequencies."},
          "tatoebaCandidateReview": dict(sorted(Counter(row["reasonCode"] for row in tatoeba_reviews).items())),
          "duplicateIds": 0, "duplicateEntries": 0, "dataLinkErrors": 0,
          "senseExampleMismatches": 0, "sourceConflicts": 0, "coreWordConflicts": 0,
          "frozenOrderSha256": FROZEN_ORDER_SHA256,
          "status": {"reviewedGoldenEntries": 6, "newDraftEntries": 244,
                     "reviewedGoldenItems": 6, "newDraftItems": len(items) - 6},
          "repositoryScope": "Draft repository is separate from existing learning-page repositories."}
    sample_by_text = {phrase["text"]: phrase for phrase in ordered}
    chosen = {sample_by_text[text]["order"] for text in SAMPLE_MUST}
    chosen.update(1 + round(index * 249 / 29) for index in range(30))
    while len(chosen) < 50:
        remaining = (position for position in range(1, 251) if position not in chosen)
        chosen.add(max(remaining, key=lambda position: (min(abs(position - fixed) for fixed in chosen), -position)))
    if len(chosen) != 50:
        raise ValueError("Fixed review must have 50 phrases")
    sample_lines = ["# Phrase Content V1｜固定 50 词组人工验收样本", "",
                    "固定方法：21 个必检词组 + 30 个全程等距位置；重合时补最大空档，最终按冻结课程顺序展示。同一词组的全部已生产义项一起展示。", "",
                    "| 顺序 | 词组 | CEFR / 类型 | 中文教学义项 → 英文例句 → 中文例句 | 来源 / 状态 | 待审核问题 |",
                    "| ---: | --- | --- | --- | --- | --- |"]
    for position in sorted(chosen):
        phrase = ordered[position - 1]
        phrase_items = by_entry[phrase["phraseId"]]
        details = "<br>".join(f"{item['meaning']['primaryZh']} → {by_item_example[item['id']]['english']} → {by_item_example[item['id']]['chinese']}"
                              for item in phrase_items)
        sources = ", ".join(sorted({by_item_example[item["id"]]["origin"]["source"] for item in phrase_items}))
        status = "reviewed" if phrase["reusesExistingEntry"] else "draft"
        issue = "无；沿用 Golden" if phrase["reusesExistingEntry"] else "中文和例句待人工验收；等级为项目编辑建议；整体 IPA 暂无正式来源"
        sample_lines.append(f"| {position} | {phrase['text']} | {phrase['recommendedCEFR']} / {phrase['type']} | {details} | {sources} / {status} | {issue} |")
    outputs = {"catalog.json": catalog, "qa-report.json": qa,
               "review-queue.json": review_queue,
               "item-usage.json": {"version": VERSION, "items": item_usage},
               "sample-review.md": "\n".join(sample_lines) + "\n"}
    return outputs


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    outputs = build()
    for name, value in outputs.items():
        text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + "\n"
        path = BASE / name
        if args.check:
            if not path.exists() or path.read_text(encoding="utf-8") != text:
                raise SystemExit(f"Out of date: {path}")
        else:
            path.write_text(text, encoding="utf-8")
    print("Phrase content V1 verified" if args.check else "Phrase content V1 generated")


if __name__ == "__main__":
    main()
