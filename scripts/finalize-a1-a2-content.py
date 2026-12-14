"""Build reproducible cross-category QA artifacts for the A1–A2 V1 content baseline."""

import argparse
import json
import re
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data/learning-content"
OUT = DATA / "a1-a2-v1-finalization"
CATEGORIES = {
    "coreWords": {
        "paths": [DATA / f"batch-{n}/catalog.json" for n in (1, 2, 3)],
        "qa": DATA / "core-word-finalization-v1/final-qa.json",
        "sourceQa": DATA / "batch-3/all-core-qa-report.json",
        "expectedKind": "word",
        "selection": DATA / "core-word-selection-v1/core-word-list-v1.json",
    },
    "phrases": {
        "paths": [DATA / "phrase-content-v1/catalog.json"],
        "qa": DATA / "phrase-content-v1/qa-report.json",
        "sourceQa": DATA / "phrase-content-v1/qa-report.json",
        "expectedKind": "phrase",
        "selection": DATA / "phrase-list-v1/phrase-list-v1.json",
    },
    "expressions": {
        "paths": [DATA / "expression-content-v1/catalog.json"],
        "qa": DATA / "expression-content-v1/qa-report.json",
        "sourceQa": DATA / "expression-content-v1/qa-report.json",
        "expectedKind": "expression",
        "selection": DATA / "expression-list-v1/expression-list-v1.json",
    },
}
MANIFEST = DATA / "pilot/source-manifest.json"
CORE_EXCEPTIONS = DATA / "core-word-finalization-v1/final-exceptions.json"
VERSION = "a1-a2-formal-content-v1-final"
SAMPLE_GROUPS = [
    {
        "caseId": "hello-word-vs-standalone-expression",
        "entryIds": ["ent_hello", "ent_expr-hello"],
        "decision": "intentional-distinct-instructional-units",
        "reason": "核心词 hello 展示句中词项/词性用法；Hello. 展示独立问候语。大小写和句末标点不同，不合并 stable ID。",
    },
    {
        "caseId": "right-word-phrase-expression",
        "entryIds": ["ent_right", "ent_on-the-right", "ent_expr-is-this-the-right-bus-for-the-city-centre"],
        "decision": "related-forms-distinct-senses-and-units",
        "reason": "right 的方向/正确义、on the right 的方位短语、right bus 中表示‘正确’的完整交通问句分别保留。",
    },
    {
        "caseId": "take-word-phrase-expression",
        "entryIds": ["ent_take", "ent_take-away", "ent_expr-could-i-have-this-to-take-away"],
        "decision": "word-phrase-utterance-distinction",
        "reason": "take 词项、take away 词组及点餐外带问句保持各自教学单位；表达中出现词组不构成重复 Entry。",
    },
    {
        "caseId": "make-word-phrasal-verb-utterance",
        "entryIds": ["ent_make", "ent_make-up-verb-phrase", "ent_expr-could-you-make-it-less-spicy"],
        "decision": "word-phrase-utterance-distinction",
        "reason": "make 词项、make up 词组和 make it less spicy 请求用途不同；make up 与 make-up 的既有独立 ID 规则保留。",
    },
]
INTENTIONAL_NORMALIZED_OVERLAPS = {
    ("hello", "ent_hello", "ent_expr-hello"),
}


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def save_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    return json.dumps(value, ensure_ascii=False, indent=2) + "\n"


def normalized_surface(text):
    return re.sub(r"[.!?]+$", "", " ".join(unicodedata.normalize("NFKC", text).strip().split()).casefold())


def load_catalogs():
    result = {}
    for category, config in CATEGORIES.items():
        parts = [read(path) for path in config["paths"]]
        result[category] = {
            "catalog": {
                "schemaVersion": parts[0]["schemaVersion"],
                "contentVersion": VERSION,
                **{key: [row for part in parts for row in part[key]]
                   for key in ("entries", "items", "examples", "evidence")},
            },
            "qa": read(config["qa"]),
            "sourceQa": read(config["sourceQa"]),
            "selection": read(config["selection"]),
            "expectedKind": config["expectedKind"],
            "originalVersions": sorted({part["contentVersion"] for part in parts}),
        }
    return result


def summarize(catalogs):
    per_category = {}
    id_registry = defaultdict(list)
    all_records = {}
    source_versions = defaultdict(Counter)
    example_sources = {}
    reference_errors = []
    malformed = []
    source_conflicts = []
    within_type_duplicates = []
    entries_without_items = {}
    items_without_examples = {}
    normalized_by_kind = defaultdict(list)

    for category, bundle in catalogs.items():
        catalog = bundle["catalog"]
        expected_kind = bundle["expectedKind"]
        entries = catalog["entries"]
        items = catalog["items"]
        examples = catalog["examples"]
        evidence = catalog["evidence"]
        if catalog["schemaVersion"] != 1 or any(entry["kind"] != expected_kind for entry in entries):
            malformed.append(f"{category}: schema version or ContentKind mismatch")
        entry_ids = {row["id"] for row in entries}
        item_ids = {row["id"] for row in items}
        example_ids = {row["id"] for row in examples}
        if len(entry_ids) != len(entries):
            within_type_duplicates.append({"category": category, "type": "entries"})
        for kind, rows in (("entries", entries), ("items", items), ("examples", examples), ("evidence", evidence)):
            seen = set()
            for row in rows:
                rid = row["id"]
                id_registry[rid].append(f"{category}:{kind}")
                if rid in seen:
                    within_type_duplicates.append({"category": category, "type": kind, "id": rid})
                seen.add(rid)
                all_records[(category, kind, rid)] = row
        entry_by_id = {row["id"]: row for row in entries}
        item_by_id = {row["id"]: row for row in items}
        items_by_entry = defaultdict(list)
        for item in items:
            items_by_entry[item["entryId"]].append(item)
            if item["entryId"] not in entry_by_id:
                reference_errors.append({"category": category, "recordId": item["id"], "reference": item["entryId"]})
            if item["cefrLevel"] not in {"A1", "A2", "B1", "B2"} or not item["meaning"].get("primaryZh", "").strip():
                malformed.append(f"{category}:{item['id']}: missing/invalid level or Chinese meaning")
        example_counts = Counter()
        for example in examples:
            example_counts[example["learningItemId"]] += 1
            if example["learningItemId"] not in item_by_id:
                reference_errors.append({"category": category, "recordId": example["id"], "reference": example["learningItemId"]})
            if not example.get("english", "").strip() or not example.get("chinese", "").strip():
                malformed.append(f"{category}:{example['id']}: missing English/Chinese example")
        missing_examples = sorted(item_id for item_id in item_ids if example_counts[item_id] == 0)
        items_without_examples[category] = missing_examples
        no_items = sorted(entry["id"] for entry in entries if not items_by_entry[entry["id"]])
        entries_without_items[category] = no_items
        evidence_targets = set()
        evidence_keys = set()
        target_ids = {"entry": entry_ids, "item": item_ids, "example": example_ids}
        for ev in evidence:
            target_kind = ev["target"]["kind"]
            target_id = ev["target"]["id"]
            if target_kind not in target_ids or target_id not in target_ids.get(target_kind, set()):
                reference_errors.append({"category": category, "recordId": ev["id"], "reference": target_id})
            evidence_targets.add((target_kind, target_id))
            source_key = (target_kind, target_id, ev["source"], ev["sourceVersion"], ev["recordId"])
            if source_key in evidence_keys:
                source_conflicts.append({"category": category, "targetId": target_id, "source": ev["source"]})
            evidence_keys.add(source_key)
            source_versions[category][f"{ev['source']}@{ev['sourceVersion']}"] += 1
        for kind, rows in (("entry", entries), ("item", items), ("example", examples)):
            for row in rows:
                if (kind, row["id"]) not in evidence_targets:
                    reference_errors.append({"category": category, "recordId": row["id"], "reference": "missing evidence"})
        canonical = Counter(normalized_surface(entry["text"]) for entry in entries)
        if any(count > 1 for count in canonical.values()):
            within_type_duplicates.append({"category": category, "type": "normalized-entry-text"})
        for entry in entries:
            normalized_by_kind[entry["kind"]].append((normalized_surface(entry["text"]), entry["id"], entry["text"]))
        counts = {
            kind: {status: sum(row["status"] == status for row in rows)
                   for status in ("draft", "reviewed", "published", "retired")}
            for kind, rows in (("entries", entries), ("learningItems", items), ("examples", examples))
        }
        example_sources[category] = dict(Counter(row["origin"]["source"] for row in examples))
        selection_entries = bundle["selection"].get("entries", [])
        per_category[category] = {
            "catalogVersions": bundle["originalVersions"],
            "entries": len(entries), "learningItems": len(items), "examples": len(examples),
            "sourceEvidenceRecords": len(evidence), "statusCounts": counts,
            "cefrLevels": dict(Counter(item["cefrLevel"] for item in items)),
            "entryItemsMissing": len(no_items), "itemsMissingExamples": len(missing_examples),
            "sourceEvidenceVersions": dict(sorted(source_versions[category].items())),
            "exampleSources": example_sources[category],
            "frozenSelectionCount": len(selection_entries),
        }

    id_collisions = {rid: locations for rid, locations in id_registry.items() if len(locations) > 1}
    if id_collisions:
        within_type_duplicates.extend({"type": "global-id", "id": rid, "locations": locations}
                                      for rid, locations in id_collisions.items())
    text_groups = defaultdict(list)
    for kind, records in normalized_by_kind.items():
        for normalized, rid, text in records:
            text_groups[normalized].append({"kind": kind, "id": rid, "text": text})
    overlaps = []
    for normalized, rows in sorted(text_groups.items()):
        if len({row["kind"] for row in rows}) > 1:
            overlaps.append({"normalizedText": normalized, "records": rows})
    intentional = []
    unexplained = []
    for overlap in overlaps:
        normalized = overlap["normalizedText"]
        ids = {row["id"] for row in overlap["records"]}
        decision = next((True for norm, first, second in INTENTIONAL_NORMALIZED_OVERLAPS
                         if normalized == norm and ids == {first, second}), None)
        if decision:
            intentional.append({**overlap, "decision": "intentional-distinct-instructional-units",
                                "reason": "hello 单词在句中作词项；Hello. 是独立问候语。"})
        else:
            unexplained.append(overlap)
    totals = {
        "entries": sum(item["entries"] for item in per_category.values()),
        "learningItems": sum(item["learningItems"] for item in per_category.values()),
        "examples": sum(item["examples"] for item in per_category.values()),
        "sourceEvidenceRecords": sum(item["sourceEvidenceRecords"] for item in per_category.values()),
    }
    cross_type_sample = build_sample(all_records)
    links = {
        "version": VERSION,
        "globalDuplicateIds": len(id_collisions),
        "duplicateIdsByCatalog": within_type_duplicates,
        "danglingReferences": reference_errors,
        "sourceConflicts": source_conflicts,
        "entryWithoutLearningItem": entries_without_items,
        "itemsWithoutExample": {key: value for key, value in items_without_examples.items()},
        "normalizedTextOverlapsAcrossKinds": overlaps,
        "intentionalDistinctUnitOverlaps": intentional,
        "unexplainedCrossKindOverlaps": unexplained,
        "makeUpIds": [record["id"] for record in all_records.values()
                      if record.get("kind") in {"word", "phrase"}
                      and record.get("text", "").casefold() in {"make up", "make-up"}],
        "crossTypeSampleGroups": len(cross_type_sample["groups"]),
    }
    if any((within_type_duplicates, reference_errors, source_conflicts, unexplained, malformed)):
        raise ValueError("New structural issue found; do not finalize without review")
    return {
        "perCategory": per_category, "totals": totals, "links": links,
        "sample": cross_type_sample, "malformed": malformed,
    }


def build_sample(all_records):
    groups = []
    for group in SAMPLE_GROUPS:
        records = []
        for entry_id in group["entryIds"]:
            match = next((record for (category, kind, rid), record in all_records.items()
                          if kind == "entries" and rid == entry_id), None)
            if match is None:
                raise ValueError(f"Fixed sample ID not found: {entry_id}")
            category = next(category for (category, kind, rid) in all_records
                            if kind == "entries" and rid == entry_id)
            entry_items = [row for (cat, kind, _), row in all_records.items()
                           if cat == category and kind == "items" and row["entryId"] == entry_id]
            examples = {(cat, row["learningItemId"]): row for (cat, kind, _), row in all_records.items()
                        if kind == "examples"}
            linked_items = []
            for item in entry_items:
                linked_items.append({
                    "item": item,
                    "examples": [examples[(category, item["id"])]]
                    if (category, item["id"]) in examples else [],
                })
            records.append({
                "category": category, "entry": match,
                "learningItems": linked_items,
            })
        groups.append({"caseId": group["caseId"], "decision": group["decision"],
                       "reason": group["reason"], "records": records})
    return {"version": VERSION, "method": "fixed IDs across kinds; no random sampling", "groups": groups}


def build_outputs():
    catalogs = load_catalogs()
    audit = summarize(catalogs)
    core_qa = read(DATA / "batch-3/all-core-qa-report.json")
    core_final = read(DATA / "core-word-finalization-v1/final-qa.json")
    core_exceptions = read(CORE_EXCEPTIONS)
    phrase_qa = read(DATA / "phrase-content-v1/qa-report.json")
    expression_qa = read(DATA / "expression-content-v1/qa-report.json")
    manifest = read(MANIFEST)
    global_status = {
        kind: {status: sum(row["status"] == status
                           for bundle in catalogs.values() for row in bundle["catalog"][kind])
               for status in ("draft", "reviewed", "published", "retired")}
        for kind in ("entries", "items", "examples")
    }
    category_summary = audit["perCategory"]
    limitations = {
        "coreWords": {
            "britfoneSourceLimitations": core_exceptions["counts"]["sourceLimitation"],
            "unresolvedEditorialItems": core_exceptions["counts"]["editorialUnresolved"],
            "editoriallyExcludedFromV1": core_exceptions["counts"]["editoriallyExcludedFromV1"],
            "slotsWithoutFormalLearningItem": len(audit["links"]["entryWithoutLearningItem"]["coreWords"]),
            "noFormalSenseReported": core_qa["totals"]["noFormalSense"],
            "detail": "Five no-item Entry are existing unresolved noun candidates; wake is explicitly excluded from V1. Do not synthesize senses or IPA.",
        },
        "phrases": {
            "humanReviewPendingEntries": phrase_qa["humanReviewPending"],
            "projectEditorialCEFREntries": phrase_qa["sourceLimitations"]["projectEditorialCEFRLevels"],
            "noVerifiedWholePhraseIPA": phrase_qa["sourceLimitations"]["newPhrasesWithoutWholePhraseIPA"],
            "unadoptedTatoebaPointers": phrase_qa["sourceLimitations"]["h1TatoebaSurfaceOccurrencesNotAdopted"],
            "detail": "Word-source ranks are not phrase-frequency evidence; IPA is optional and no word-level IPA was concatenated.",
        },
        "expressions": {
            "humanReviewPendingEntries": expression_qa["humanReviewPendingEntries"],
            "projectEditorialCEFREntries": expression_qa["sourceLimitations"]["projectEditorialCEFRLevels"],
            "noVerifiedWholeUtteranceIPA": expression_qa["sourceLimitations"]["newExpressionsWithoutVerifiedWholeUtteranceIPA"],
            "unadoptedTatoebaPointers": expression_qa["sourceLimitations"]["unreviewedTatoebaExactPointersNotAdopted"],
            "detail": "No independent expression frequency ranking; Tatoeba exact occurrence pointers are not example approval or CEFR evidence.",
        },
    }
    sources_used = {ev["source"] for bundle in catalogs.values() for ev in bundle["catalog"]["evidence"]}
    source_details = {}
    for key, record in manifest["sources"].items():
        source_key = {"cefrJ": "cefr-j", "ngsl": "ngsl", "ngslSpoken": "ngsl-spoken",
                      "britfone": "britfone", "tatoeba": "tatoeba"}.get(key)
        if source_key in sources_used:
            source_details[source_key] = {
                field: record[field] for field in ("name", "version", "license", "attribution", "usageNotice", "provenanceNote")
                if field in record
            }
    source_summary = {
        "version": VERSION,
        "sourceManifest": "data/learning-content/pilot/source-manifest.json",
        "sources": source_details,
        "evidenceByCategory": {name: item["sourceEvidenceVersions"] for name, item in category_summary.items()},
        "examplesByCategory": {name: item["exampleSources"] for name, item in category_summary.items()},
        "tatoebaExamplesTotal": sum(item["exampleSources"].get("tatoeba", 0) for item in category_summary.values()),
        "projectAuthoredExamplesTotal": sum(item["exampleSources"].get("project", 0) for item in category_summary.values()),
        "licenseReminder": "Preserve source attributions and license notices on redistribution; confirm CEFR-J publication requirements before public release per the manifest.",
    }
    qa_report = {
        "version": VERSION,
        "totals": audit["totals"],
        "categories": category_summary,
        "expectedCountsVerified": {
            "coreWords": category_summary["coreWords"]["entries"] == 2081 and category_summary["coreWords"]["learningItems"] == 2265,
            "phrases": category_summary["phrases"]["entries"] == 250 and category_summary["phrases"]["learningItems"] == 272,
            "expressions": category_summary["expressions"]["entries"] == 150 and category_summary["expressions"]["learningItems"] == 151,
            "combined": audit["totals"]["entries"] == 2481 and audit["totals"]["learningItems"] == 2688,
        },
        "globalStatusCounts": global_status,
        "structuralIntegrity": {"globalDuplicateIds": audit["links"]["globalDuplicateIds"],
                                "withinCatalogDuplicates": audit["links"]["duplicateIdsByCatalog"],
                                "danglingReferences": audit["links"]["danglingReferences"],
                                "sourceConflicts": audit["links"]["sourceConflicts"],
                                "unexplainedCrossKindOverlaps": audit["links"]["unexplainedCrossKindOverlaps"],
                                "intentionalCrossKindOverlaps": audit["links"]["intentionalDistinctUnitOverlaps"]},
        "contentChecks": {
            "completeLearningItems": audit["totals"]["learningItems"] - sum(len(v) for v in audit["links"]["itemsWithoutExample"].values()),
            "itemsWithoutExample": sum(len(v) for v in audit["links"]["itemsWithoutExample"].values()),
            "englishChinesePairsPresent": sum(item["examples"] for item in category_summary.values()),
            "coreWordsFinalizationPartition": core_final["finalStatusCounts"],
            "phrasesContentComplete": phrase_qa["componentComplete"],
            "expressionsContentComplete": expression_qa["contentComplete"],
            "confirmedExpressionIssuesRepairedInI3": expression_qa.get("confirmedIssuesRepairedThisPass", 0),
        },
        "repositoryValidation": {"method": "Existing createContentRepository with combined, unmodified category catalogs and includeUnpublished for audit only.",
                                 "automatedTest": "tests/a1-a2-content-finalization.spec.ts"},
        "sourceAndStatusSummary": "source-status-summary.json",
        "knownLimitations": "known-limitations.json",
    }
    baseline = [
        "# A1–A2 Formal Learning Content V1｜最终封版说明", "",
        "本基线汇总既有 Core Words V1、Phrase Content V1 与 Expression Content V1，不复制或重写教材 Catalog。课程范围为 2481 个 Entry、2688 个 LearningItem 和 2688 组英中示例。", "",
        "## 完整性与读取",
        "三类 Catalog 通过现有 Content V1 schema 校验；联合 Repository 回归覆盖类型筛选、等级筛选、稳定 ID 读取、Entry/Item/Example 关联和审核状态。这个审计 Repository 只在测试中临时组合，不改变学习页面现有 Repository 范围。", "",
        "Core Words 的 6 个无 LearningItem Entry 已由既有裁定解释：5 个属于仍未解决的词义候选，`wake` 已明确排除于 V1。不得自动补义项。", "",
        "## 审核状态",
        f"Entry：{global_status['entries']['draft']} draft、{global_status['entries']['reviewed']} reviewed、{global_status['entries']['published']} published。",
        f"LearningItem：{global_status['items']['draft']} draft、{global_status['items']['reviewed']} reviewed、{global_status['items']['published']} published。",
        f"Example：{global_status['examples']['draft']} draft、{global_status['examples']['reviewed']} reviewed、{global_status['examples']['published']} published。",
        "通过统一结构 QA 不会把 draft 晋升为 reviewed 或 published；正式教材数据与结构完成封版不等于逐条人工审核或正式发布。", "",
        "## 保留的限制",
        "Core Words 保留 61 个 Britfone 覆盖限制、10 个编辑未决项和 `wake` 的 V1 排除裁定。Phrase 与 Expression 的整体 IPA 缺口、编辑建议 CEFR、未采纳 Tatoeba 候选及来源许可条件均列于配套限制文件。", "",
        "本版本用于阶段 3.5 的稳定教材数据基线。正式学习页面仍只读取原有发布入口；draft 内容仍须在正式上线前按项目规则审核。",
    ]
    return {
        "unified-qa-report.json": qa_report,
        "cross-type-link-qa.json": audit["links"],
        "known-limitations.json": limitations,
        "source-status-summary.json": source_summary,
        "cross-type-sample.json": audit["sample"],
        "final-baseline.md": "\n".join(baseline) + "\n",
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    for name, data in build_outputs().items():
        path = OUT / name
        text = data if isinstance(data, str) else save_json(path, data)
        if args.check:
            if not path.exists() or path.read_text(encoding="utf-8") != text:
                raise SystemExit(f"Out of date: {path}")
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
    print("A1–A2 V1 cross-category QA verified" if args.check else "A1–A2 V1 cross-category QA generated")


if __name__ == "__main__":
    main()
