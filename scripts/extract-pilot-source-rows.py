"""Retain only official CEFR-J and Britfone rows needed by the Golden plan.

Usage: python3 scripts/extract-pilot-source-rows.py plan.json cefr-all.csv britfone.main.csv output-dir
Source row numbers refer to the original CEFR-J ALL worksheet (header is row 1).
"""

import csv
import json
import re
import sys
from pathlib import Path


def extract(plan_path, cefr_path, britfone_path, output_dir):
    plan = json.loads(Path(plan_path).read_text(encoding="utf-8"))
    entries = {entry["id"]: entry for entry in plan["entries"]}
    cefr_terms = {
        item.get("cefrSourceHeadword", entries[item["entryId"]]["text"]).casefold()
        for item in plan["items"]
    }
    britfone_terms = {
        entry["text"].casefold() for entry in plan["entries"] if entry["kind"] == "word"
    }
    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=True)
    with open(cefr_path, encoding="utf-8", newline="") as source, \
            (output / "cefr-j-selected.csv").open("x", encoding="utf-8", newline="") as target:
        reader = csv.DictReader(source)
        writer = csv.DictWriter(target, fieldnames=[*reader.fieldnames, "sourceRow"], lineterminator="\n")
        writer.writeheader()
        count_cefr = 0
        for row_number, row in enumerate(reader, start=2):
            if row["headword"].casefold() in cefr_terms and row["CEFR"] in ("A1", "A2"):
                writer.writerow({**row, "sourceRow": str(row_number)})
                count_cefr += 1
    count_ipa = 0
    with open(britfone_path, encoding="utf-8") as source, \
            (output / "britfone-selected.csv").open("x", encoding="utf-8", newline="") as target:
        for source_row, line in enumerate(source, start=1):
            headword = line.split(",", 1)[0]
            base = re.sub(r"\(\d+\)$", "", headword).replace("_", " ").casefold()
            if base in britfone_terms:
                target.write(f"{line.rstrip()},{source_row}\n")
                count_ipa += 1
    return count_cefr, count_ipa


if __name__ == "__main__":
    if len(sys.argv) != 5:
        raise SystemExit("Usage: python3 scripts/extract-pilot-source-rows.py plan.json cefr-all.csv britfone.csv output-dir")
    cefr, ipa = extract(*sys.argv[1:])
    print(f"Retained {cefr} CEFR-J rows and {ipa} Britfone rows")
