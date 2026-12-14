"""Verify selected Golden pairs against one official weekly export and retain only those rows.

Usage: python3 scripts/extract-tatoeba-pilot.py golden-plan.json eng.bz2 cmn.bz2 eng-cmn-links.bz2 output-dir
The three compressed inputs must come from the same Tatoeba export date.
"""

import bz2
import json
import sys
from pathlib import Path


def extract(plan_path, english_path, chinese_path, links_path, output_dir):
    plan = json.loads(Path(plan_path).read_text(encoding="utf-8"))
    pairs = {(example["englishId"], example["chineseId"]) for example in plan["examples"] if example["source"] == "tatoeba"}
    if not pairs:
        raise ValueError("Plan has no Tatoeba pairs")
    linked = set()
    with bz2.open(links_path, "rt", encoding="utf-8") as source:
        for line in source:
            first, second = line.rstrip("\n").split("\t")
            if (first, second) in pairs:
                linked.add((first, second))
    if linked != pairs:
        raise ValueError(f"Unlinked pairs: {sorted(pairs - linked)}")
    wanted = {sentence_id: "eng" for sentence_id, _ in pairs}
    wanted.update({sentence_id: "cmn" for _, sentence_id in pairs})
    found = {}
    for path, expected_language in [(english_path, "eng"), (chinese_path, "cmn")]:
        with bz2.open(path, "rt", encoding="utf-8") as source:
            for line in source:
                sentence_id, language, text = line.rstrip("\n").split("\t", 2)
                if wanted.get(sentence_id) == expected_language and language == expected_language:
                    found[sentence_id] = (language, text)
    if set(found) != set(wanted):
        raise ValueError(f"Missing or wrong-language sentences: {sorted(set(wanted) - set(found))}")
    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=True)
    with (output / "tatoeba-sentences.tsv").open("x", encoding="utf-8", newline="") as sentences:
        for sentence_id in sorted(found, key=int):
            language, text = found[sentence_id]
            sentences.write(f"{sentence_id}\t{language}\t{text}\n")
    with (output / "tatoeba-links.tsv").open("x", encoding="utf-8", newline="") as links:
        for english_id, chinese_id in sorted(pairs, key=lambda pair: (int(pair[0]), int(pair[1]))):
            links.write(f"{english_id}\t{chinese_id}\n")
    return len(pairs)


if __name__ == "__main__":
    if len(sys.argv) != 6:
        raise SystemExit("Usage: python3 scripts/extract-tatoeba-pilot.py plan.json eng.bz2 cmn.bz2 links.bz2 output-dir")
    print(f"Verified {extract(*sys.argv[1:])} linked pairs")
