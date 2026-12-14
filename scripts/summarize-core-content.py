"""Reproduce full-course QA and the unresolved editorial queue from frozen batches."""
from __future__ import annotations

import hashlib
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data/learning-content"
OUT = DATA / "batch-3"
CORE = DATA / "core-word-selection-v1"


def read(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write(name: str, value: dict, check: bool) -> None:
    path = OUT / name
    rendered = json.dumps(value, ensure_ascii=False, indent=2) + "\n"
    if check:
        if not path.exists() or path.read_text(encoding="utf-8") != rendered:
            raise ValueError(f"Saved full-course artifact differs: {name}")
    elif not path.exists() or path.read_text(encoding="utf-8") != rendered:
        path.write_text(rendered, encoding="utf-8")


def build(check: bool = False) -> tuple[dict, dict]:
    batches = []
    for number, expected_range in ((1, (1, 300)), (2, (301, 800)), (3, (801, 2081))):
        folder = DATA / f"batch-{number}"
        scope = read(folder / "scope.json")
        if tuple(scope["curriculumPositions"]) != expected_range:
            raise ValueError(f"Batch {number} curriculum range changed")
        batches.append((number, folder, scope, read(folder / "catalog.json"),
                        read(folder / "qa-report.json"), read(folder / "editorial-review.json")))

    frozen = read(CORE / "core-word-list-v1.json")["entries"]
    slots = [slot for _, _, scope, _, _, _ in batches for slot in scope["entries"]]
    if len(frozen) != 2081 or len(slots) != 2081 or [row["entryId"] for row in slots] != [row["entryId"] for row in frozen]:
        raise ValueError("Full-course scope differs from the frozen 2081 words")

    items, entries, examples, evidence = ([], [], [], [])
    counts = Counter()
    status = defaultdict(Counter)
    missing_categories = ("noFormalSense", "sensePending", "chinesePending", "examplePending",
                          "primaryIpaPending", "alternateVariantPending", "missingBritfoneRaw",
                          "sourcePending", "goldenEditorialPending")
    for _, _, _, catalog, qa, _ in batches:
        entries.extend(catalog["entries"])
        items.extend(catalog["items"])
        examples.extend(catalog["examples"])
        evidence.extend(catalog["evidence"])
        for kind in ("entries", "items", "examples"):
            status[kind].update(row["status"] for row in catalog[kind])
        for field in missing_categories:
            counts[field] += qa["componentCounts"][field]
        for field in ("underlyingEntries", "skeletons", "completedCoreWords", "needsReviewCoreWords",
                      "chineseMeanings", "displayIpaEntries", "formalExamples", "tatoebaAdopted",
                      "projectAuthoredExamples", "sourceConflicts", "stableIdConflicts"):
            counts[field] += qa.get(field, 0)

    def duplicate_count(rows: list[dict], key: str = "id") -> int:
        return sum(amount - 1 for amount in Counter(row[key] for row in rows).values() if amount > 1)

    duplicates = {"entries": duplicate_count(entries), "learningItems": duplicate_count(items),
                  "examples": duplicate_count(examples), "evidence": duplicate_count(evidence),
                  "entrySensePairs": sum(amount - 1 for amount in
                                         Counter((row["entryId"], row["senseKey"]) for row in items).values()
                                         if amount > 1)}
    if any(duplicates.values()) or counts["stableIdConflicts"] or counts["sourceConflicts"]:
        raise ValueError("Full-course duplicate ID or source conflict")
    total = {"coreWords": 2081, "underlyingEntries": counts["underlyingEntries"],
             "formalEntries": len(entries), "skeletons": counts["skeletons"],
             "learningItems": len(items), "chineseMeanings": counts["chineseMeanings"],
             "displayIpaEntries": counts["displayIpaEntries"], "examples": len(examples),
             "fullyCompleteCoreWords": counts["completedCoreWords"],
             "needsReviewCoreWords": counts["needsReviewCoreWords"],
             **{key: counts[key] for key in missing_categories},
             "tatoebaExamples": counts["tatoebaAdopted"],
             "projectAuthoredExamples": counts["projectAuthoredExamples"]}
    if total["fullyCompleteCoreWords"] + total["needsReviewCoreWords"] != 2081 or total["examples"] != counts["formalExamples"]:
        raise ValueError("Full-course QA totals are inconsistent")

    def metric(value: int, denominator: int) -> dict:
        return {"count": value, "percent": round(value * 100 / denominator, 1), "denominator": denominator}

    full_qa = {
        "version": "core-content-full-course-qa-v1",
        "curriculumPositions": [1, 2081],
        "totals": total,
        "statusCounts": {kind: dict(status[kind]) for kind in ("entries", "items", "examples")},
        "duplicates": duplicates,
        "sourceConflicts": counts["sourceConflicts"],
        "stableIdConflicts": counts["stableIdConflicts"],
        "metrics": {
            "coreWordDenominator": {key: metric(value, 2081) for key, value in total.items()
                                    if key not in ("tatoebaExamples", "projectAuthoredExamples")},
            "exampleSources": {key: metric(total[key], len(examples))
                               for key in ("tatoebaExamples", "projectAuthoredExamples")},
            "status": {kind: {state: metric(value, len(rows)) for state, value in status[kind].items()}
                       for kind, rows in (("entries", entries), ("items", items), ("examples", examples))},
        },
        "batchInputsSha256": {f"batch{number}": {name: sha(folder / name) for name in
                              ("scope.json", "catalog.json", "qa-report.json", "editorial-review.json")}
                              for number, folder, _, _, _, _ in batches},
    }

    source = {row["entryId"]: row for row in read(CORE / "core-source-evidence-v1.json")["entries"]}
    skeletons = {row["id"]: row for row in read(CORE / "learning-item-skeletons-v1.json")["entries"]}
    queue = {key: [] for key in missing_categories}
    for number, _, scope, catalog, _, review in batches:
        by_entry = {row["id"]: row for row in catalog["entries"]}
        by_item = defaultdict(list)
        by_example = defaultdict(list)
        for item in catalog["items"]:
            by_item[item["entryId"]].append(item)
        for example in catalog["examples"]:
            by_example[example["learningItemId"]].append(example)
        skeleton_review = defaultdict(list)
        pronunciation_review = defaultdict(list)
        components = {row["entryId"]: row for row in review["componentQa"]}
        for row in review["skeletons"]:
            skeleton_review[row["entryId"]].append(row)
        for row in review["pronunciation"]:
            pronunciation_review[row["entryId"]].append(row["reason"])
        for slot in scope["entries"]:
            entry_id, word, position = slot["entryId"], slot["word"], slot["position"]
            component = components.get(entry_id)
            if not component:
                continue
            flags = component["flags"]
            if not any(flags.values()):
                continue
            formal_entry = by_entry.get(entry_id)
            pronunciation = formal_entry.get("pronunciation", {}) if formal_entry else {}
            raw = pronunciation.get("rawVariants", [])
            canonical = [record for record in source[entry_id]["britfone"]
                         if record.get("matchedForm", "").casefold() == word.casefold()]
            base = {"position": position, "word": word, "entryId": entry_id, "batch": number}
            reviewed_items = by_item[entry_id]
            unresolved = skeleton_review[entry_id]
            if flags["noFormalSense"]:
                queue["noFormalSense"].append({**base, "partOfSpeech": [row["partOfSpeech"] for row in unresolved],
                                                "reason": [row["reason"] for row in unresolved]})
            if flags["sensePending"]:
                queue["sensePending"].append({**base, "unresolved": [
                    {"partOfSpeech": row["partOfSpeech"], "skeletonId": row["skeletonId"],
                     "cefrLevels": skeletons[row["skeletonId"]]["cefrLevels"],
                     "cefrRecordIds": skeletons[row["skeletonId"]]["cefrRecordIds"],
                     "reason": row["reason"]} for row in unresolved]})
            if flags["chinesePending"]:
                queue["chinesePending"].append({**base, "learningItemIds": [item["id"] for item in reviewed_items
                                                                          if not item["meaning"].get("primaryZh")]})
            if flags["examplePending"]:
                queue["examplePending"].append({**base, "learningItemIds": [item["id"] for item in reviewed_items
                                                                          if not by_example[item["id"]]],
                                                "reason": "No approved teaching example for this specific sense"})
            if flags["primaryIpaPending"]:
                queue["primaryIpaPending"].append({**base, "britfoneMissing": flags["missingBritfoneRaw"],
                                                   "existingBritfone": [{"recordId": row["recordId"],
                                                                          "rawIpa": row["metadata"]["rawIpa"]}
                                                                         for row in canonical],
                                                   "reason": pronunciation_review[entry_id]})
            if flags["alternateVariantPending"]:
                queue["alternateVariantPending"].append({**base,
                    "primaryDisplayIpa": pronunciation.get("displayIpa"),
                    "rawVariants": raw,
                    "reason": pronunciation_review[entry_id] or ["Additional Britfone variant usage needs editorial review"]})
            for key in ("missingBritfoneRaw", "sourcePending", "goldenEditorialPending"):
                if flags[key]:
                    queue[key].append({**base, "reason": pronunciation_review[entry_id] if key == "missingBritfoneRaw" else
                                       ["Editorial component needs review"]})

    for key in missing_categories:
        queue[key].sort(key=lambda row: row["position"])
        if len(queue[key]) != total[key]:
            raise ValueError(f"Full-course review list differs from QA count: {key}")
    full_queue = {"version": "core-content-full-review-v1", "curriculumPositions": [1, 2081],
                  "counts": {key: len(queue[key]) for key in missing_categories}, "issues": queue}
    write("all-core-qa-report.json", full_qa, check)
    write("all-core-review-queue.json", full_queue, check)
    return full_qa, full_queue


if __name__ == "__main__":
    report, _ = build(check="--check" in sys.argv)
    print(json.dumps(report["totals"], ensure_ascii=False, indent=2))
