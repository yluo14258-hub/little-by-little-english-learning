"""Extract one CEFR-J Wordlist 1.6 worksheet to CSV using Python's standard library.

Usage: python3 scripts/extract-cefr-j-wordlist.py official.xlsx output.csv [ALL]
The worksheet name is explicit so A1/A2 and ALL are never silently mixed.
"""

import csv
import re
import sys
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PACKAGE_REL = "http://schemas.openxmlformats.org/package/2006/relationships"
EXPECTED_HEADER = ["headword", "pos", "CEFR", "CoreInventory 1", "CoreInventory 2", "Threshold"]


def column_number(cell_ref):
    letters = re.match(r"[A-Z]+", cell_ref)
    if not letters:
        raise ValueError(f"Invalid cell reference: {cell_ref}")
    result = 0
    for letter in letters.group():
        result = result * 26 + ord(letter) - ord("A") + 1
    return result - 1


def extract(input_path, output_path, sheet_name="ALL"):
    with ZipFile(input_path) as workbook:
        book = ET.fromstring(workbook.read("xl/workbook.xml"))
        sheets = {
            sheet.get("name"): sheet.get(f"{{{REL}}}id")
            for sheet in book.findall(f".//{{{MAIN}}}sheet")
        }
        if sheet_name not in sheets:
            raise ValueError(f"Worksheet {sheet_name!r} not found; available: {', '.join(sheets)}")
        relationships = ET.fromstring(workbook.read("xl/_rels/workbook.xml.rels"))
        targets = {rel.get("Id"): rel.get("Target") for rel in relationships.findall(f"{{{PACKAGE_REL}}}Relationship")}
        target = targets[sheets[sheet_name]]
        if not target or ".." in Path(target).parts:
            raise ValueError("Unexpected worksheet path")
        sheet_path = target.lstrip("/") if target.startswith("/") else f"xl/{target}"
        shared = []
        if "xl/sharedStrings.xml" in workbook.namelist():
            strings = ET.fromstring(workbook.read("xl/sharedStrings.xml"))
            for item in strings.findall(f"{{{MAIN}}}si"):
                shared.append("".join(node.text or "" for node in item.findall(f".//{{{MAIN}}}t")))
        sheet = ET.fromstring(workbook.read(sheet_path))
        rows = []
        for row in sheet.findall(f".//{{{MAIN}}}sheetData/{{{MAIN}}}row"):
            values = [""] * len(EXPECTED_HEADER)
            for cell in row.findall(f"{{{MAIN}}}c"):
                column = column_number(cell.get("r", ""))
                if column >= len(values):
                    continue
                raw = cell.find(f"{{{MAIN}}}v")
                if cell.get("t") == "s" and raw is not None:
                    value = shared[int(raw.text)]
                elif cell.get("t") == "inlineStr":
                    value = "".join(node.text or "" for node in cell.findall(f".//{{{MAIN}}}t"))
                else:
                    value = raw.text if raw is not None and raw.text is not None else ""
                values[column] = value
            if any(values):
                rows.append(values)
        if not rows or rows[0] != EXPECTED_HEADER:
            raise ValueError(f"Unexpected {sheet_name} header: {rows[0] if rows else 'empty'}")
        with open(output_path, "x", encoding="utf-8", newline="") as output:
            writer = csv.writer(output)
            writer.writerows(rows)
    return len(rows) - 1


if __name__ == "__main__":
    if len(sys.argv) not in (3, 4):
        raise SystemExit("Usage: python3 scripts/extract-cefr-j-wordlist.py official.xlsx output.csv [ALL]")
    count = extract(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) == 4 else "ALL")
    print(f"Extracted {count} records")
