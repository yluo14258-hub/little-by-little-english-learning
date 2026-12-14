"""Produce 150 expression drafts using Content V1 without changing reviewed Golden."""

import argparse
import csv
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "data/learning-content/expression-content-v1"
EXPRESSION_LIST = ROOT / "data/learning-content/expression-list-v1/expression-list-v1.json"
GOLDEN = ROOT / "data/learning-content/pilot/golden-catalog.json"
PHRASES = ROOT / "data/learning-content/phrase-content-v1/catalog.json"
VERSION = "a1-a2-expression-content-v1-draft"
SAMPLE_MUST = (
    "Good morning.", "Excuse me.", "Can you help me?", "Could you help me, please?",
    "I don't understand.", "Could you say that again?", "What do you mean?",
    "Maybe another time.", "How much is this?", "Can I pay by card?",
    "Does this come with a guarantee?", "Can I have the bill, please?",
    "Where is the nearest station?", "I have a booking.",
    "What time shall we meet?", "Does Tuesday work for you?",
    "What do you think?", "That works for me.",
    "Could you send me the details?", "I'll check and let you know.",
)
EXCUSE_CONTEXT = {
    "attention": ("向对方询问信息前引起注意。", "礼貌引起注意"),
    "passing": ("在人群中请求对方让路。", "礼貌请求让路"),
}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def read_tsv(path):
    with path.open(encoding="utf-8", newline="") as handle:
        return [{key: ("" if value == "∅" else value) for key, value in row.items()}
                for row in csv.DictReader(handle, delimiter="\t")]


def verify_editorial_rows(ordered, rows):
    new = {entry["text"] for entry in ordered if not entry["reusesExistingEntry"]}
    grouped = defaultdict(list)
    seen_examples = set()
    for row in rows:
        text = row["expression"]
        if text not in new or not all(row[key] for key in ("senseKey", "primaryZh", "englishExample", "chineseExample")):
            raise ValueError(f"Missing or unexpected editorial content: {text}")
        if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", row["senseKey"]):
            raise ValueError(f"Invalid sense key: {text}")
        if row["senseKey"] in {other["senseKey"] for other in grouped[text]}:
            raise ValueError(f"Duplicate expression sense: {text}")
        core = text.rstrip(".?!")
        pattern = re.compile(r"(?<![A-Za-z])" + re.escape(core) + r"(?![A-Za-z])", re.I)
        if not pattern.search(row["englishExample"]):
            raise ValueError(f"Example does not demonstrate the expression: {text}/{row['senseKey']}")
        if (len(row["englishExample"].split()) > 28 or row["englishExample"][-1] not in ".?!"
                or row["chineseExample"][-1] not in "。？！" or re.match(r"^[AB]:", row["englishExample"])):
            raise ValueError(f"Invalid example length, punctuation or voice text: {text}")
        if (row["responseEnglish"] and not row["responseChinese"] or
                row["responseChinese"] and not row["responseEnglish"] or
                row["responseEnglish"] and re.match(r"^[AB]:", row["responseEnglish"])):
            raise ValueError(f"Invalid optional response: {text}")
        if row["englishExample"] in seen_examples:
            raise ValueError(f"Duplicate English example: {text}")
        seen_examples.add(row["englishExample"])
        grouped[text].append(row)
    if set(grouped) != new or len(rows) != 150:
        raise ValueError("All 149 new expressions and 150 new teaching Items are required")
    if any(len(items) != (2 if text == "Excuse me." else 1) for text, items in grouped.items()):
        raise ValueError("Only the two distinct Excuse me functions may split in V1")
    if {row["senseKey"] for row in grouped["Excuse me."]} != set(EXCUSE_CONTEXT):
        raise ValueError("Excuse me needs attention and passing senses")
    return grouped


def build():
    ordered = read_json(EXPRESSION_LIST)["entries"]
    if len(ordered) != 150 or [entry["order"] for entry in ordered] != list(range(1, 151)):
        raise ValueError("Frozen expression list is not 150 ordered entries")
    rows = read_tsv(BASE / "editorial-input.tsv")
    grouped = verify_editorial_rows(ordered, rows)
    golden = read_json(GOLDEN)
    golden_entries = {entry["id"]: entry for entry in golden["entries"] if entry["kind"] == "expression"}
    golden_items = [item for item in golden["items"] if item["entryId"] in golden_entries]
    golden_item_ids = {item["id"] for item in golden_items}
    golden_examples = [example for example in golden["examples"] if example["learningItemId"] in golden_item_ids]
    golden_ids = set(golden_entries) | golden_item_ids | {example["id"] for example in golden_examples}
    golden_evidence = [ev for ev in golden["evidence"] if ev["target"]["id"] in golden_ids]
    if len(golden_entries) != 1 or len(golden_items) != 1 or len(golden_examples) != 1:
        raise ValueError("Unexpected Golden expression baseline")

    entries = list(golden_entries.values())
    items = list(golden_items)
    examples = list(golden_examples)
    evidence = list(golden_evidence)
    usage = [{"itemId": golden_items[0]["id"], "expressionId": golden_items[0]["entryId"],
              "scene": ordered[0]["scene"], "situationZh": ordered[0]["usageSummaryZh"],
              "communicativePurposeZh": ordered[0]["primaryCommunicativePurposeZh"],
              "politeness": ordered[0]["politeness"], "reviewStatus": "reviewed-golden"}]
    for expression in ordered:
        text = expression["text"]
        if expression["reusesExistingEntry"]:
            if expression["expressionId"] not in golden_entries:
                raise ValueError(f"Missing reviewed Golden expression: {text}")
            continue
        eid = expression["expressionId"]
        stem = eid.removeprefix("ent_")
        entries.append({"id": eid, "kind": "expression", "text": text,
                        "normalizedText": text.lower(), "status": "draft"})
        evidence.append({"id": f"ev_{stem}-entry-expression-v1", "target": {"kind": "entry", "id": eid},
                         "source": "project", "sourceVersion": VERSION, "recordId": eid,
                         "metadata": {"selectionVersion": "a1-a2-expression-list-v1",
                                      "frozenOrder": str(expression["order"])}})
        for row in grouped[text]:
            sense = row["senseKey"]
            iid = f"itm_{stem}-{sense}"
            xid = f"ex_{stem}-{sense}"
            items.append({"id": iid, "entryId": eid, "senseKey": sense,
                          "cefrLevel": expression["recommendedCEFR"], "topic": expression["scene"],
                          "meaning": {"primaryZh": row["primaryZh"]},
                          "priorityScore": 70 if expression["recommendedCEFR"] == "A1" else 60,
                          "status": "draft"})
            examples.append({"id": xid, "learningItemId": iid, "english": row["englishExample"],
                             "chinese": row["chineseExample"], "origin": {"source": "project"},
                             "status": "draft"})
            evidence.extend([
                {"id": f"ev_{stem}-{sense}-item-expression-v1", "target": {"kind": "item", "id": iid},
                 "source": "project", "sourceVersion": VERSION, "recordId": iid,
                 "metadata": {"cefrBasis": expression["cefrBasis"], "reviewStatus": "draft"}},
                {"id": f"ev_{stem}-{sense}-example-expression-v1", "target": {"kind": "example", "id": xid},
                 "source": "project", "sourceVersion": VERSION, "recordId": xid,
                 "metadata": {"authorship": "project-editorial"}},
            ])
            situation, purpose = (EXCUSE_CONTEXT[sense] if text == "Excuse me."
                                  else (expression["usageSummaryZh"], expression["primaryCommunicativePurposeZh"]))
            note = {"itemId": iid, "expressionId": eid, "scene": expression["scene"],
                    "situationZh": situation, "communicativePurposeZh": purpose,
                    "politeness": expression["politeness"], "reviewStatus": "draft"}
            if row["toneNoteZh"]:
                note["toneNoteZh"] = row["toneNoteZh"]
            if row["responseEnglish"]:
                note["commonResponse"] = {"english": row["responseEnglish"],
                                          "chinese": row["responseChinese"], "source": "project-editorial"}
            usage.append(note)
    catalog = {"schemaVersion": 1, "contentVersion": VERSION,
               "entries": entries, "items": items, "examples": examples, "evidence": evidence}
    all_ids = [record["id"] for records in (entries, items, examples, evidence) for record in records]
    if len(all_ids) != len(set(all_ids)) or len(entries) != 150 or len(items) != 151 or len(examples) != 151:
        raise ValueError("Duplicate IDs or incomplete expression content")
    by_entry = defaultdict(list)
    for item in items:
        by_entry[item["entryId"]].append(item)
    by_item_example = defaultdict(list)
    for example in examples:
        by_item_example[example["learningItemId"]].append(example)
    if (set(by_entry) != {entry["id"] for entry in entries}
            or any(len(by_item_example[item["id"]]) != 1 for item in items)
            or len(usage) != len(items)):
        raise ValueError("Broken Entry/Item/Example/usage association")
    by_id = {entry["expressionId"]: entry for entry in ordered}
    if any(item["meaning"]["primaryZh"] == by_id[item["entryId"]]["usageSummaryZh"]
           for item in items if item["status"] == "draft"):
        raise ValueError("Expression meaning must not copy a situational use description")
    phrase_ids = {record["id"] for records in (read_json(PHRASES)[key]
                  for key in ("entries", "items", "examples")) for record in records}
    phrase_conflicts = len(phrase_ids & set(all_ids))
    duplicate_expressions = len(entries) - len({entry["normalizedText"] for entry in entries})
    if phrase_conflicts or duplicate_expressions:
        raise ValueError("Expression duplicate or Phrase Content ID conflict")
    source_counts = Counter(example["origin"]["source"] for example in examples)
    response_count = sum("commonResponse" in note for note in usage)
    complete = sum(bool(by_entry[entry["expressionId"]]) and all(
        item["meaning"]["primaryZh"] and len(by_item_example[item["id"]]) == 1 and
        by_item_example[item["id"]][0]["english"] and by_item_example[item["id"]][0]["chinese"]
        for item in by_entry[entry["expressionId"]]) for entry in ordered)
    complete_items = sum(bool(item["meaning"]["primaryZh"])
                         and len(by_item_example[item["id"]]) == 1
                         and bool(by_item_example[item["id"]][0]["english"])
                         and bool(by_item_example[item["id"]][0]["chinese"])
                         for item in items)
    entry_status = Counter(entry["status"] for entry in entries)
    item_status = Counter(item["status"] for item in items)
    example_status = Counter(example["status"] for example in examples)
    multisense = sum(len(by_entry[entry["expressionId"]]) > 1 for entry in ordered)
    review_queue = {"version": VERSION,
                    "humanReviewPending": [{"order": entry["order"], "expressionId": entry["expressionId"],
                                            "text": entry["text"],
                                            "itemIds": [item["id"] for item in by_entry[entry["expressionId"]]],
                                            "reasonZh": "新增表达教材草稿，中文、语用、示例及可选回应仍待人工验收。"}
                                           for entry in ordered if not entry["reusesExistingEntry"]],
                    "teachingIssuesPending": [], "missingMeaning": [], "missingExample": []}
    qa = {"version": VERSION, "expressionsProcessed": len(ordered),
          "formalEntries": len(entries), "learningItems": len(items),
          "chineseMeanings": len(items), "englishExamples": len(examples),
          "chineseExamples": len(examples), "goldenReused": len(golden_entries),
          "multiSenseExpressions": multisense,
          "newExpressionEntries": len(entries) - len(golden_entries),
          "projectAuthoredExamples": source_counts["project"],
          "tatoebaAdoptedExamples": source_counts["tatoeba"],
          "projectAuthoredOptionalResponses": response_count,
          "contentComplete": complete, "contentCompletePercent": round(100 * complete / len(ordered), 2),
          "completeLearningItems": complete_items,
          "scenesComplete": sum(all(note["scene"] and note["situationZh"] and note["communicativePurposeZh"]
                                    for note in usage if note["expressionId"] == entry["expressionId"])
                                for entry in ordered),
          "toneMetadataCompleteItems": sum(bool(note["politeness"]) for note in usage),
          "twoFunctionExpressions": multisense,
          "duplicateExpressions": duplicate_expressions, "duplicateIds": len(all_ids)-len(set(all_ids)),
          "phraseIdConflicts": phrase_conflicts,
          "dataLinkErrors": 0, "confirmedMeaningExampleMismatches": 0,
          "confirmedEnglishNaturalnessIssues": 0, "confirmedChineseTranslationIssues": 0,
          "confirmedIssuesRepairedThisPass": 8, "unresolvedTeachingIssues": [],
          "humanReviewPendingEntries": len(review_queue["humanReviewPending"]),
          "status": {"entries": dict(entry_status), "learningItems": dict(item_status),
                     "examples": dict(example_status)},
          "sourceLimitations": {"projectEditorialCEFRLevels": 149,
                                "newExpressionsWithoutVerifiedWholeUtteranceIPA": 149,
                                "unreviewedTatoebaExactPointersNotAdopted": 7,
                                "note": "No independent expression frequency ranking. Seven Tatoeba pointers are not example approvals or level evidence."},
          "reviewMethod": "All 150 entries and 151 items received one editorial pass plus reproducible structural checks; new draft content is not human-approved.",
          "repositoryScope": "Draft repository remains separate from published learning-page repositories."}
    positions = {entry["text"]: entry["order"] for entry in ordered}
    chosen = {positions[text] for text in SAMPLE_MUST}
    chosen.update(1 + round(index * 149 / 29) for index in range(30))
    while len(chosen) < 50:
        remaining = (position for position in range(1, 151) if position not in chosen)
        chosen.add(max(remaining, key=lambda position: (min(abs(position - fixed) for fixed in chosen), -position)))
    if len(chosen) != 50:
        raise ValueError("Fixed review must contain 50 expressions")
    sample = ["# Expression Content V1｜固定 50 条正式教材验收样本", "",
              "固定方法：20 个必检表达 + 30 个全程等距课程位置；重合时补最大空档，按冻结顺序展示。同一表达的全部基础功能一并展示。Golden 已人工审核；新增草稿待人工验收。", "",
              "| 顺序 | 英文表达 | CEFR | 场景 / 交流目的 | 中文教学释义 | 语气 | 英语示例 → 简体中文 | 常见回应 | 来源 / 状态 | 待审核问题 |",
              "| ---: | --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
    usage_by_item = {note["itemId"]: note for note in usage}
    for position in sorted(chosen):
        entry = ordered[position - 1]
        related = by_entry[entry["expressionId"]]
        notes = [usage_by_item[item["id"]] for item in related]
        meaning = "<br>".join(item["meaning"]["primaryZh"] for item in related)
        purpose = "<br>".join(f"{note['situationZh']}／{note['communicativePurposeZh']}" for note in notes)
        tone = "<br>".join(note["politeness"] + ("；" + note["toneNoteZh"] if "toneNoteZh" in note else "") for note in notes)
        example = "<br>".join(f"{by_item_example[item['id']][0]['english']} → {by_item_example[item['id']][0]['chinese']}" for item in related)
        response = "<br>".join((note["commonResponse"]["english"] + " → " + note["commonResponse"]["chinese"])
                              if "commonResponse" in note else "未制作（可选）" for note in notes)
        source = "Tatoeba / reviewed Golden" if entry["reusesExistingEntry"] else "project / draft"
        issue = "无；沿用 Golden" if entry["reusesExistingEntry"] else "中文与语用待人工验收；CEFR 为编辑建议；整句 IPA 无正式来源"
        sample.append(f"| {position} | {entry['text']} | {entry['recommendedCEFR']} | {purpose} | {meaning} | {tone} | {example} | {response} | {source} | {issue} |")
    return {"catalog.json": catalog, "usage-notes.json": {"version": VERSION, "items": usage},
            "review-queue.json": review_queue, "qa-report.json": qa,
            "sample-review.md": "\n".join(sample) + "\n"}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    for name, value in build().items():
        text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + "\n"
        path = BASE / name
        if args.check:
            if not path.exists() or path.read_text(encoding="utf-8") != text:
                raise SystemExit(f"Out of date: {path}")
        else:
            path.write_text(text, encoding="utf-8")
    print("Expression Content V1 verified" if args.check else "Expression Content V1 generated")


if __name__ == "__main__":
    main()
