"""Retain official ranking rows used by Golden entries, preserving source row numbers.

Usage: python3 scripts/extract-pilot-frequency-rows.py plan.json stats.csv output.csv rank-column
Rows with unavailable ranks are left out; the full metadata audit records them separately.
"""

import csv
import json
import sys
from pathlib import Path


def extract(plan_path, source_path, output_path, rank_column):
    plan = json.loads(Path(plan_path).read_text(encoding="utf-8"))
    terms = {entry["text"].casefold() for entry in plan["entries"]}
    count = 0
    with open(source_path, encoding="utf-8-sig", newline="") as source, \
            open(output_path, "x", encoding="utf-8", newline="") as target:
        reader = csv.DictReader(source)
        if "Lemma" not in reader.fieldnames or rank_column not in reader.fieldnames:
            raise ValueError(f"Unexpected columns: {reader.fieldnames}")
        writer = csv.DictWriter(target, fieldnames=[*reader.fieldnames, "sourceRow"], lineterminator="\n")
        writer.writeheader()
        for row_number, row in enumerate(reader, start=2):
            if row["Lemma"].casefold() in terms and row[rank_column].isdigit():
                writer.writerow({**row, "sourceRow": str(row_number)})
                count += 1
    return count


if __name__ == "__main__":
    if len(sys.argv) != 5:
        raise SystemExit("Usage: python3 scripts/extract-pilot-frequency-rows.py plan.json stats.csv output.csv rank-column")
    print(f"Retained {extract(*sys.argv[1:])} frequency rows")
