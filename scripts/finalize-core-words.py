"""Rebuild the frozen 2081-word finalization audit; never publish to live pages."""
from __future__ import annotations

import json
import importlib.util
import re
import subprocess
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data/learning-content"
OUT = DATA / "core-word-finalization-v1"
BASE = "df6db2ccd2048500a198a0e92058d7c6c0e1da5e"
MANDATORY = {1, 3, 4, 10, 26, 34, 35, 104, 147, 168, 184, 223, 264, 290, 310,
             369, 389, 394, 419, 522, 574, 603, 652, 723, 801, 802, 849, 922,
             935, 981, 1029, 1051, 1101, 1169, 1228, 1288, 1350, 1376, 1428, 1448,
             1500, 1548, 1564, 1630, 1660, 1706, 1710, 1826, 1829, 1875, 1909,
             1927, 1939, 1958, 1967,
             1984, 2055, 2081}
EDITORIAL_REASONS = {
    "bank": "Golden 的存钱动词义项仍是 draft；本次补例句不等于人工批准该义项。",
    "close": "形容词 /s/ 与动词 /z/ 分属不同义项；现有 Entry 级主展示尚未确认动词义项读音关联。",
    "contact": "名词、动词已建项，但两种重音尚未与各 LearningItem 明确关联。",
    "dig": "CEFR-J 仅给出 noun 词性，无法证明 A1 首版应教考古挖掘还是其它名词用法。",
    "float": "CEFR-J 仅给出 noun 词性，无法在花车、饮品等不同名词义项间可靠选择。",
    "pardon": "来源 noun 标注无法区分日常 Pardon? 用法与正式的‘宽恕’名词义；不强建 A1 义项。",
    "right": "Golden 的方向副词仍是 draft；noun 候选又可能是方向或权利，现有证据不足以选择。",
    "spread": "来源 noun 标注不足以在传播、范围、涂抹物等义项间可靠选择。",
    "underline": "来源 noun 标注不足以确认 A1 首版独立名词用法；常见的动词用法不能借此代替。",
    "use": "名词 /s/ 与动词 /z/ 分属不同义项；现有 Entry 级主展示尚未确认动词义项读音关联。",
}


def read(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def unique_reasons(decisions: list[dict]) -> list[str]:
    """Keep distinct editorial notes in first-seen order without losing POS decisions."""
    return list(dict.fromkeys(row["reason"] for row in decisions))


def prior(path: str):
    data = subprocess.check_output(["git", "show", f"{BASE}:{path}"], cwd=ROOT)
    return json.loads(data)


def save(name: str, data: object, check: bool):
    text = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    path = OUT / name
    if check:
        if not path.exists() or path.read_text(encoding="utf-8") != text:
            raise ValueError(f"Finalization artifact differs: {name}")
    elif not path.exists() or path.read_text(encoding="utf-8") != text:
        path.write_text(text, encoding="utf-8")


def build(check: bool = False):
    frozen = read(DATA / "core-word-selection-v1/core-word-list-v1.json")["entries"]
    source = {row["entryId"]: row for row in read(DATA / "core-word-selection-v1/core-source-evidence-v1.json")["entries"]}
    if len(frozen) != 2081:
        raise ValueError("Frozen core list changed")
    batches = [(n, read(DATA / f"batch-{n}/catalog.json"),
                read(DATA / f"batch-{n}/editorial-review.json")) for n in (1, 2, 3)]
    full = read(DATA / "batch-3/all-core-qa-report.json")
    before = prior("data/learning-content/batch-3/all-core-qa-report.json")["totals"]
    entries = {row["id"]: row for _, catalog, _ in batches for row in catalog["entries"]}
    items = {row["id"]: row for _, catalog, _ in batches for row in catalog["items"]}
    examples = {row["id"]: row for _, catalog, _ in batches for row in catalog["examples"]}
    items_by_entry = defaultdict(list)
    examples_by_item = defaultdict(list)
    for row in items.values():
        items_by_entry[row["entryId"]].append(row)
    for row in examples.values():
        examples_by_item[row["learningItemId"]].append(row)
    components = {row["entryId"]: row for _, _, review in batches for row in review["componentQa"]}
    excluded = defaultdict(list)
    skeleton_review = defaultdict(list)
    pronunciation_review = defaultdict(list)
    for _, _, review in batches:
        for row in review["excludedSkeletons"]:
            excluded[row["entryId"]].append(row)
        for row in review["skeletons"]:
            skeleton_review[row["entryId"]].append(row)
        for row in review["pronunciation"]:
            pronunciation_review[row["entryId"]].append(row["reason"])
    sense_decisions = read(OUT / "sense-adjudications.json")
    expected_exclusions = {target for group in sense_decisions["excludedFromIndependentV1Items"]
                           for target in group["targets"]}
    actual_exclusions = {f"{row['word']}|{row['partOfSpeech']}"
                         for rows in excluded.values() for row in rows}
    if expected_exclusions != actual_exclusions:
        raise ValueError("Sense adjudication does not match all excluded skeletons")
    variant_decisions = read(OUT / "variant-adjudications.json")
    expected_variants = {row["word"] for key in ("accepted", "unresolved")
                         for row in variant_decisions[key]}
    actual_variants = {row["word"] for _, _, review in batches
                       for row in review["variantAdjudications"]}
    if expected_variants != actual_variants:
        raise ValueError("Variant adjudication does not match all reviewed variants")
    statuses = {}
    source_limits = []
    unresolved = []
    excluded_words = []
    for position, slot in enumerate(frozen, 1):
        entry_id, word = slot["entryId"], slot["word"]
        flag = components.get(entry_id, {}).get("flags", {})
        raw_missing = not any(row.get("matchedForm", "").casefold() == word.casefold()
                              for row in source[entry_id]["britfone"])
        no_item = not items_by_entry[entry_id]
        deliberately_excluded = no_item and bool(excluded[entry_id]) and not skeleton_review[entry_id]
        editorial_flags = [key for key in ("sensePending", "chinesePending", "examplePending",
                                            "alternateVariantPending", "sourcePending", "goldenEditorialPending")
                           if flag.get(key)]
        if flag.get("primaryIpaPending") and not raw_missing:
            editorial_flags.append("primaryIpaPending")
        if no_item and not deliberately_excluded:
            editorial_flags.append("noFormalSense")
        if deliberately_excluded:
            state = "editoriallyExcludedFromV1"
            excluded_words.append({"position": position, "word": word, "entryId": entry_id,
                                   "reason": excluded[entry_id]})
        elif editorial_flags:
            state = "unresolvedEditorial"
            unresolved.append({"position": position, "word": word, "entryId": entry_id,
                               "partOfSpeech": slot["partOfSpeech"],
                               "learningItemIds": [row["id"] for row in items_by_entry[entry_id]],
                               "remainingIssues": editorial_flags,
                               "existingEvidence": {
                                   "cefrJRecordIds": [row["recordId"] for row in source[entry_id]["cefrJ"]],
                                   "britfone": [{"recordId": row["recordId"], "rawIpa": row["metadata"]["rawIpa"]}
                                                 for row in source[entry_id]["britfone"]
                                                 if row.get("matchedForm", "").casefold() == word.casefold()],
                                   "skeletonReview": skeleton_review[entry_id],
                                   "pronunciationReview": pronunciation_review[entry_id]},
                               "whyNotSafelyResolved": EDITORIAL_REASONS[word]})
        elif raw_missing:
            state = "completeWithSourceLimitation"
        else:
            state = "complete"
        if raw_missing:
            source_limits.append({"position": position, "word": word, "entryId": entry_id,
                                  "component": "displayIpa", "reason": "No canonical-form Britfone record in the frozen source snapshot",
                                  "sourceLimitation": "Britfone 3.0.1 does not cover this spelling"})
        statuses[entry_id] = state
    counts = dict(Counter(statuses.values()))
    if sum(counts.values()) != 2081 or full["totals"]["displayIpaEntries"] != len(
            [row for row in entries.values() if row.get("pronunciation", {}).get("displayIpa")]):
        raise ValueError("Final status totals disagree with batch QA")
    producer_spec = importlib.util.spec_from_file_location("core_batch_producer", ROOT / "scripts/produce-core-batch-1.py")
    if not producer_spec or not producer_spec.loader:
        raise ValueError("Cannot load the existing example target-word rule")
    producer = importlib.util.module_from_spec(producer_spec)
    producer_spec.loader.exec_module(producer)
    target_misses = [row["id"] for row in examples.values()
                     if not producer.words_in(row["english"], entries[items[row["learningItemId"]]["entryId"]]["text"])]
    traditional = [row["id"] for row in examples.values() if re.search(
        "[這們會說學時點電開關現體還為見發給裡樣嗎氣間語題書種聽飯買賣過愛幫難車運飛紅綠黃兒雙對號後進]", row["chinese"])]
    literal = [row["id"] for row in examples.values() if re.search(
        "有测试|有考试|这食物|做了一个决定|进行了一次|有一个问题|做一个测试", row["chinese"])]
    empty = [row["id"] for row in examples.values() if not row["english"].strip() or not row["chinese"].strip()]
    final_qa = {"version": "core-words-v1-final-qa", "coreWords": 2081,
                "content": {key: full["totals"][key] for key in ("formalEntries", "learningItems",
                    "chineseMeanings", "displayIpaEntries", "examples", "tatoebaExamples",
                    "projectAuthoredExamples")},
                "finalStatusCounts": counts,
                "rawComponentCounts": {key: full["totals"][key] for key in ("noFormalSense", "sensePending",
                    "examplePending", "primaryIpaPending", "alternateVariantPending", "missingBritfoneRaw",
                    "goldenEditorialPending")},
                "integrity": {"duplicates": full["duplicates"], "sourceConflicts": full["sourceConflicts"],
                              "stableIdConflicts": full["stableIdConflicts"]},
                "focusedExampleScan": {"scanned": len(examples), "targetFormMisses": target_misses,
                                       "traditionalCharacterHits": traditional, "knownLiteralCalqueHits": literal,
                                       "emptyTexts": empty}}
    old = {kind: {} for kind in ("entries", "items", "examples")}
    for n in (1, 2, 3):
        catalog = prior(f"data/learning-content/batch-{n}/catalog.json")
        for kind in old:
            old[kind].update({row["id"]: row for row in catalog[kind]})
    new = {"entries": entries, "items": items, "examples": examples}
    changes = {}
    for kind in new:
        changes[kind] = {"addedIds": sorted(set(new[kind]) - set(old[kind])),
                         "added": [new[kind][key] for key in sorted(set(new[kind]) - set(old[kind]))],
                         "removedIds": sorted(set(old[kind]) - set(new[kind])),
                         "changed": [{"id": key, "before": old[kind][key], "after": new[kind][key]}
                                     for key in sorted(set(new[kind]) & set(old[kind]))
                                     if new[kind][key] != old[kind][key]]}
    if any(changes[kind]["removedIds"] for kind in changes):
        raise ValueError("Existing stable ID removed")
    golden = read(DATA / "pilot/golden-catalog.json")
    golden_entry_ids = {row["id"] for row in golden["entries"]}
    golden_item_ids = {row["id"] for row in golden["items"]}
    golden_reviewed_item_ids = {row["id"] for row in golden["items"] if row["status"] == "reviewed"}
    reviewed_display_filled = sum(key in golden_entry_ids and
                                  not old["entries"].get(key, {}).get("pronunciation", {}).get("displayIpa") and
                                  bool(row.get("pronunciation", {}).get("displayIpa"))
                                  for key, row in entries.items())
    report = {"version": "core-words-v1-final-adjudication", "baselineCommit": BASE,
              "before": before, "after": final_qa,
              "changeCounts": {"addedEntry": len(changes["entries"]["addedIds"]),
                               "addedLearningItem": len(changes["items"]["addedIds"]),
                               "addedExample": len(changes["examples"]["addedIds"]),
                               "displayIpaFilled": sum(not old["entries"].get(key, {}).get("pronunciation", {}).get("displayIpa")
                                                       and bool(row.get("pronunciation", {}).get("displayIpa"))
                                                       for key, row in entries.items()),
                               "reviewedEmptyDisplayFilled": reviewed_display_filled,
                               "goldenEmptyExampleFilled": sum(row["learningItemId"] in golden_item_ids
                                                              for row in changes["examples"]["added"]),
                               "reviewedEmptyExampleFilled": sum(row["learningItemId"] in golden_reviewed_item_ids
                                                                 for row in changes["examples"]["added"]),
                               "staleFlagsCleared": reviewed_display_filled,
                               "senseSkeletonsExcluded": sum(len(rows) for rows in excluded.values()),
                               "variantAdjudicated": sum(row["decision"] == "accepted"
                                                        for _, _, review in batches
                                                        for row in review["variantAdjudications"]),
                               "englishExampleCorrected": sum(a["before"]["english"] != a["after"]["english"]
                                                              for a in changes["examples"]["changed"]),
                               "chineseExampleCorrected": sum(a["before"]["chinese"] != a["after"]["chinese"]
                                                              for a in changes["examples"]["changed"]),
                               "chineseMeaningCorrected": sum(a["before"]["meaning"] != a["after"]["meaning"]
                                                              for a in changes["items"]["changed"])},
              "changes": changes,
              "excludedSenseDecisions": [{"entryId": entry_id, "word": rows[0]["word"],
                                          "targets": [{"skeletonId": row["skeletonId"],
                                                       "partOfSpeech": row["partOfSpeech"]} for row in rows],
                                          "notes": unique_reasons(rows)}
                                         for entry_id, rows in excluded.items() if rows],
              "sourceLimitations": source_limits, "unresolvedEditorial": unresolved,
              "excludedWords": excluded_words}
    exceptions = {"version": "core-words-v1-final-exceptions",
                  "counts": {"sourceLimitation": len(source_limits),
                             "editorialUnresolved": len(unresolved),
                             "editoriallyExcludedFromV1": len(excluded_words)},
                  "sourceLimitation": source_limits,
                  "editorialUnresolved": unresolved,
                  "editoriallyExcludedFromV1": excluded_words}
    positions = set(MANDATORY)
    for i in range(80):
        if len(positions) == 80:
            break
        positions.add(round(1 + i * 2080 / 79))
    if len(positions) < 80:
        positions.update(p for p in range(1, 2082) if p not in positions and len(positions) < 80)
    sample = []
    for position in sorted(positions):
        slot = frozen[position - 1]
        entry_id = slot["entryId"]
        entry = entries.get(entry_id)
        component = components.get(entry_id, {})
        issue = next((row for row in unresolved if row["entryId"] == entry_id), None)
        limitation = next((row for row in source_limits if row["entryId"] == entry_id), None)
        sample.append({"position": position, "english": slot["word"], "entryId": entry_id,
                       "displayIpa": entry.get("pronunciation", {}).get("displayIpa") if entry else None,
                       "pronunciationNote": component.get("pronunciationNote"),
                       "items": [{"learningItemId": item["id"], "partOfSpeech": item["partOfSpeech"],
                                  "cefr": item["cefrLevel"], "chinese": item["meaning"]["primaryZh"],
                                  "englishExample": examples_by_item[item["id"]][0]["english"] if examples_by_item[item["id"]] else None,
                                  "chineseExample": examples_by_item[item["id"]][0]["chinese"] if examples_by_item[item["id"]] else None,
                                  "source": examples_by_item[item["id"]][0]["origin"]["source"] if examples_by_item[item["id"]] else None}
                                 for item in items_by_entry[entry_id]],
                       "contentStatus": statuses[entry_id],
                       "finalIssueOrLimitation": issue or limitation or
                       (unique_reasons(excluded[entry_id]) if excluded[entry_id] else None)})
    sampled_items = [item for row in sample for item in row["items"]]
    if (len(sample) != 80 or not {"complete", "completeWithSourceLimitation", "unresolvedEditorial",
                                  "editoriallyExcludedFromV1"} <= {row["contentStatus"] for row in sample}
            or not {row["position"] for row in unresolved} <= positions
            or not {"A1", "A2"} <= {item["cefr"] for item in sampled_items}
            or not {"noun", "verb", "adjective", "adverb", "determiner", "auxiliary"} <= {
                item["partOfSpeech"] for item in sampled_items}
            or not {"project", "tatoeba"} <= {item["source"] for item in sampled_items}
            or not {"good", "mark", "test", "read", "can"} <= {row["english"] for row in sample}):
        raise ValueError("Fixed final sample lacks coverage")
    md = ["# Core Words V1 · Fixed 80-word final review", "",
          "| # | English | POS / CEFR | 中文 | display IPA | Pronunciation note | English example | 中文例句 | Source | Status / issue |",
          "| ---: | --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
    for row in sample:
        for item in row["items"] or [{}]:
            issue = row["finalIssueOrLimitation"]
            if isinstance(issue, dict) and "remainingIssues" in issue:
                issue_text = ", ".join(issue["remainingIssues"]) + ": " + issue["whyNotSafelyResolved"]
            elif isinstance(issue, dict) and "sourceLimitation" in issue:
                issue_text = issue["sourceLimitation"]
            elif isinstance(issue, list):
                issue_text = "; ".join(issue)
            else:
                issue_text = ""
            cells = [str(row["position"]), row["english"],
                     f"{item.get('partOfSpeech', '—')} / {item.get('cefr', '—')}",
                     item.get("chinese", "—"), row["displayIpa"] or "—",
                     row["pronunciationNote"] or "—", item.get("englishExample") or "—",
                     item.get("chineseExample") or "—", item.get("source") or "—",
                     row["contentStatus"] + ("; " + issue_text if issue_text else "")]
            md.append("| " + " | ".join(str(c).replace("|", "\\|") for c in cells) + " |")
    save("final-qa.json", final_qa, check)
    save("final-adjudication-report.json", report, check)
    save("final-exceptions.json", exceptions, check)
    save("fixed-80-review.json", {"version": "core-words-v1-fixed-80", "entries": sample}, check)
    save("fixed-80-review.md", "\n".join(md) + "\n", check)
    return final_qa, report


if __name__ == "__main__":
    qa, report = build("--check" in sys.argv)
    print(json.dumps({"status": qa["finalStatusCounts"], "changes": report["changeCounts"]},
                     ensure_ascii=False, indent=2))
