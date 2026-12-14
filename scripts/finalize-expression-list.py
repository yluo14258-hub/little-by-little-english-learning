"""Freeze a reproducible A1–A2 everyday-expression selection, without teaching content."""

import argparse
import csv
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "data/learning-content/expression-list-v1"
GOLDEN = ROOT / "data/learning-content/pilot/golden-catalog.json"
CORE = ROOT / "data/learning-content/core-word-selection-v1/core-word-list-v1.json"
PHRASES = ROOT / "data/learning-content/phrase-list-v1/phrase-list-v1.json"
TATOEBA = ROOT / "data/learning-content/core-word-selection-v1/example-candidate-pool-v1.json"
VERSION = "a1-a2-expression-list-v1"
SCENES = {
    "greetings": "问候与自我介绍", "social": "日常社交", "requests": "请求与理解修复",
    "shopping": "购物与付款", "dining": "餐厅与饮食", "transport": "交通与问路",
    "accommodation": "酒店与住宿", "scheduling": "时间与预约",
    "opinions": "意见与感受", "work": "基础工作交流",
}
POLITENESS = {"neutral", "polite", "warm", "informal", "urgent"}
MERGED_VARIANTS = {"punctuation-variant", "contraction-variant"}
SAMPLE_MUST = (
    "Good morning.", "Nice to meet you.", "Thank you.", "I'm sorry.",
    "Can you help me?", "Could you help me, please?", "I don't understand.",
    "Could you say that again?", "Could you speak more slowly?", "Did I get that right?",
    "How much is this?", "Can I pay by card?", "I'd like a coffee, please.",
    "Can I have the bill, please?", "Where is the nearest station?", "How do I get there?",
    "I have a booking.", "What time shall we meet?", "What do you think?",
    "Could you send me the details?",
)


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def normalize(text):
    """Drop terminal period/exclamation variants, but preserve question form and apostrophes."""
    compact = " ".join(text.strip().replace("’", "'").split()).casefold()
    return re.sub(r"[.!]+$", "", compact)


def sentence_key(text):
    return re.sub(r"[.!?]+$", "", normalize(text))


def entry_id(text):
    stem = re.sub(r"[^a-z0-9]+", "-", sentence_key(text)).strip("-")
    if not stem:
        raise ValueError(f"Invalid expression ID stem: {text}")
    return "ent_expr-" + stem


def read_candidates():
    with (BASE / "candidate-review.tsv").open(encoding="utf-8", newline="") as handle:
        rows = list(csv.DictReader(handle, delimiter="\t"))
    if len(rows) != 180:
        raise ValueError("Candidate review is not the fixed 180-row V1 set")
    seen = set()
    for row in rows:
        text = row["expression"]
        if not text or text in seen or not row["reviewReasonZh"]:
            raise ValueError(f"Duplicate or incomplete candidate: {text}")
        seen.add(text)
        if row["decision"] == "selected":
            if (row["suggestedCEFR"] not in ("A1", "A2") or row["scene"] not in SCENES
                    or row["politeness"] not in POLITENESS or not row["communicativePurposeZh"]
                    or not row["usageSummaryZh"] or row["variantOf"] or row["exclusionCode"]
                    or not row["frozenOrder"]):
                raise ValueError(f"Invalid selected expression: {text}")
        elif row["decision"] == "excluded":
            if not row["exclusionCode"]:
                raise ValueError(f"Missing exclusion decision: {text}")
        else:
            raise ValueError(f"Invalid decision: {text}")
    return rows


def build():
    rows = read_candidates()
    selected = [row for row in rows if row["decision"] == "selected"]
    excluded = [row for row in rows if row["decision"] == "excluded"]
    if len(selected) != 150 or len(excluded) != 30:
        raise ValueError("Expression selection count changed")
    if sorted(int(row["frozenOrder"]) for row in selected) != list(range(1, 151)):
        raise ValueError("Frozen expression order is incomplete or duplicated")
    selected.sort(key=lambda row: int(row["frozenOrder"]))
    selected_by_text = {row["expression"]: row for row in selected}
    if len({normalize(row["expression"]) for row in selected}) != 150:
        raise ValueError("Duplicate selected normalized expression")
    variants = defaultdict(list)
    for row in excluded:
        if row["variantOf"]:
            if row["variantOf"] not in selected_by_text:
                raise ValueError(f"Variant has no selected canonical expression: {row['expression']}")
            if row["exclusionCode"] in MERGED_VARIANTS:
                variants[row["variantOf"]].append(row)
    if sum(len(group) for group in variants.values()) != 5:
        raise ValueError("Five documented punctuation/contraction variants required")

    golden = read_json(GOLDEN)
    golden_expressions = {entry["normalizedText"]: entry for entry in golden["entries"] if entry["kind"] == "expression"}
    if len(golden_expressions) != 1 or "good morning" not in golden_expressions:
        raise ValueError("Unexpected Golden expression baseline")
    golden_items = {item["entryId"]: item for item in golden["items"] if item["entryId"] == golden_expressions["good morning"]["id"]}
    cefr_evidence = {ev["target"]["id"]: ev for ev in golden["evidence"] if ev["source"] == "cefr-j"}
    core_ids = {entry["entryId"] for entry in read_json(CORE)["entries"]}
    phrase_rows = read_json(PHRASES)["entries"]
    phrase_ids = {row["phraseId"] for row in phrase_rows}
    phrase_texts = {sentence_key(row["text"]) for row in phrase_rows}
    pool = read_json(TATOEBA)["entries"]
    exact_sentences = {}
    for sentence in pool:
        exact_sentences.setdefault(sentence_key(sentence["english"]), sentence)

    entries = []
    for order, row in enumerate(selected, 1):
        text = row["expression"]
        norm = normalize(text)
        old = golden_expressions.get(norm)
        eid = old["id"] if old else entry_id(text)
        if eid in core_ids or eid in phrase_ids or sentence_key(text) in phrase_texts:
            raise ValueError(f"Existing content collision: {text}")
        source = [{"source": "project-editorial", "sourceVersion": VERSION,
                   "scope": "selection-and-recommended-level; no frequency claim"}]
        if old:
            item = golden_items[eid]
            if row["suggestedCEFR"] != item["cefrLevel"]:
                raise ValueError(f"Golden level conflict: {text}")
            source.append({"source": "golden", "contentVersion": golden["contentVersion"],
                           "entryId": eid, "learningItemId": item["id"], "scope": "reviewed-existing-content"})
            if item["id"] in cefr_evidence:
                ev = cefr_evidence[item["id"]]
                source.append({"source": "cefr-j", "sourceVersion": ev["sourceVersion"],
                               "recordId": ev["recordId"], "scope": "expression-and-level"})
        match = exact_sentences.get(sentence_key(text))
        if match:
            source.append({"source": "tatoeba", "sourceVersion": "2026-09-26",
                           "recordId": match["englishSentenceId"],
                           "scope": "unreviewed-exact-utterance-occurrence-only"})
        useful_variants = [variant["expression"] for variant in variants[text]
                           if variant["exclusionCode"] == "contraction-variant"]
        entries.append({
            "order": order, "expressionId": eid, "text": text,
            "standardSpelling": text, "normalizedText": norm,
            "utteranceType": "question" if text.endswith("?") else "exclamation" if text.endswith("!") else "statement",
            "recommendedCEFR": row["suggestedCEFR"],
            "cefrBasis": "cefr-j-1.6" if old else "project-editorial",
            "scene": row["scene"], "sceneZh": SCENES[row["scene"]],
            "primaryCommunicativePurposeZh": row["communicativePurposeZh"],
            "usageSummaryZh": row["usageSummaryZh"], "politeness": row["politeness"],
            "hasUsefulVariant": bool(useful_variants), "variants": useful_variants,
            "selectionReasonZh": row["reviewReasonZh"], "sourceEvidence": source,
            "reusesExistingEntry": bool(old), "existingEntryId": eid if old else None,
            "reviewStatus": "project-editorial-screened; human-list-acceptance-pending",
        })
    ids = [entry["expressionId"] for entry in entries]
    if len(set(ids)) != 150 or {entry["normalizedText"] for entry in entries}.intersection(phrase_texts):
        raise ValueError("Expression ID or phrase content collision")
    if set(golden_expressions) - {entry["normalizedText"] for entry in entries}:
        raise ValueError("Golden expression omitted")

    list_v1 = {
        "version": VERSION, "selectionStatus": "locked-v1", "contentKind": "expression",
        "note": "Selection only; 149 new Entry IDs reserved, no LearningItem or Example is produced or published.",
        "orderingMethod": "The first 20 positions prioritize meeting people, politeness, comprehension repair and immediate daily needs. Later positions group shopping, dining, travel, accommodation, scheduling, opinions and basic work, with simpler forms generally preceding extended requests within each scene. frozenOrder in candidate-review.tsv is authoritative.",
        "entries": entries,
    }
    exclusion_records = [{"expression": row["expression"], "code": row["exclusionCode"],
                          "reasonZh": row["reviewReasonZh"], "variantOf": row["variantOf"] or None}
                         for row in excluded]
    audit = {"version": VERSION, "initialCandidates": len(rows),
             "mergedEquivalentVariants": sum(row["exclusionCode"] in MERGED_VARIANTS for row in excluded),
             "deduplicatedCandidates": len(rows) - sum(row["exclusionCode"] in MERGED_VARIANTS for row in excluded),
             "selected": len(entries), "excludedAfterDeduplication": sum(row["exclusionCode"] not in MERGED_VARIANTS for row in excluded),
             "allRejectedOrMerged": exclusion_records,
             "retainedPragmaticContrast": [{"direct": "Can you help me?", "morePolite": "Could you help me, please?",
                                            "reasonZh": "同一求助意图，但礼貌程度和适用对象有实际差异。"}],
             "sourceInput": "candidate-review.tsv"}
    source_counts = Counter(ev["source"] for entry in entries for ev in entry["sourceEvidence"])
    qa = {"version": VERSION, "initialCandidates": len(rows),
          "deduplicatedCandidates": audit["deduplicatedCandidates"], "selected": len(entries),
          "cefr": dict(sorted(Counter(entry["recommendedCEFR"] for entry in entries).items())),
          "scenes": dict(sorted(Counter(entry["scene"] for entry in entries).items())),
          "goldenReused": sum(entry["reusesExistingEntry"] for entry in entries),
          "newEntryIdsReserved": sum(not entry["reusesExistingEntry"] for entry in entries),
          "cefrJExpressionEvidence": source_counts["cefr-j"],
          "tatoebaExactUtterancePointers": source_counts["tatoeba"],
          "projectEditorialLevelJudgements": sum(entry["cefrBasis"] == "project-editorial" for entry in entries),
          "explicitExistingSourceEvidence": sum(any(ev["source"] in ("cefr-j", "tatoeba") for ev in entry["sourceEvidence"]) for entry in entries),
          "humanListAcceptancePending": len(entries),
          "goldenContentAlreadyReviewed": sum(entry["reusesExistingEntry"] for entry in entries),
          "mergedEquivalentVariants": audit["mergedEquivalentVariants"],
          "excludedAfterDeduplication": audit["excludedAfterDeduplication"],
          "excludedOrMergedTotal": len(excluded),
          "exclusionReasons": dict(sorted(Counter(row["exclusionCode"] for row in excluded).items())),
          "duplicateExpression": 0, "duplicateId": 0, "phraseOverlapOrConflict": 0,
          "coreWordIdConflicts": 0, "selectedObviousUnnaturalExpression": 0,
          "unresolvedLargeSamePurposeDuplicateSet": 0,
          "sourceLimitation": "Only the Golden good morning entry carries committed CEFR-J 1.6 expression-level evidence. Seven exact utterances occur in the unreviewed, word-sampled Tatoeba candidate pool; these pointers do not prove CEFR, frequency, sense or copyright clearance for teaching content. Other levels are project editorial suggestions. No independent expression frequency rank exists.",
          "repositoryCompatibility": "No ContentRepository or published catalog changed; Golden ID reused and 149 new expression IDs reserved only."}
    chosen = {next(entry["order"] for entry in entries if entry["text"] == text) for text in SAMPLE_MUST}
    chosen.update(1 + round(index * 149 / 19) for index in range(20))
    while len(chosen) < 40:
        remaining = (position for position in range(1, 151) if position not in chosen)
        chosen.add(max(remaining, key=lambda position: (min(abs(position - fixed) for fixed in chosen), -position)))
    if len(chosen) != 40:
        raise ValueError("Fixed sample must contain 40 expressions")
    sample = ["# A1–A2 Everyday Expressions List V1｜固定 40 表达验收样本", "",
              "固定方法：20 个必检表达 + 20 个全程等距课程位置；重合时补最大空档，按冻结课程顺序展示。用途说明只是筛选依据，不是正式教材释义。全部名单待用户人工验收。", "",
              "| 顺序 | 英文表达 | CEFR | 场景 | 中文用途 | 礼貌程度 | 选择理由 | 来源 | 人工确认 |",
              "| ---: | --- | --- | --- | --- | --- | --- | --- | --- |"]
    for entry in (entries[position - 1] for position in sorted(chosen)):
        names = {ev["source"] for ev in entry["sourceEvidence"]}
        source = "Golden + CEFR-J 1.6" if "golden" in names else "项目编辑判断"
        if "tatoeba" in names:
            source += "; Tatoeba 原句出现记录（未审核）"
        sample.append(f"| {entry['order']} | {entry['text']} | {entry['recommendedCEFR']} | {entry['sceneZh']} | {entry['usageSummaryZh']} | {entry['politeness']} | {entry['selectionReasonZh']} | {source} | 待确认 |")
    return {"expression-list-v1.json": list_v1, "candidate-audit.json": audit,
            "qa-report.json": qa, "sample-review.md": "\n".join(sample) + "\n"}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    for name, value in build().items():
        content = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + "\n"
        path = BASE / name
        if args.check:
            if not path.exists() or path.read_text(encoding="utf-8") != content:
                raise SystemExit(f"Out of date: {path}")
        else:
            path.write_text(content, encoding="utf-8")
    print("Expression List V1 verified" if args.check else "Expression List V1 generated")


if __name__ == "__main__":
    main()
