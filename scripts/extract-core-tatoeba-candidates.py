"""Stream the pinned Tatoeba text snapshot into a bounded, Entry-level review pool.

Usage: python3 scripts/extract-core-tatoeba-candidates.py CORE_LIST MANIFEST ENG_BZ2 CMN_BZ2 LINKS_BZ2 OUTPUT
No audio, translation rewrite, POS inference, or published ExampleSentence is produced.
"""

import bz2
import hashlib
import json
import re
import sys
from pathlib import Path

TOKEN = re.compile(r"[A-Za-z](?:\.[A-Za-z])+\.|[A-Za-z]+(?:[-'’][A-Za-z]+)*\.?|[0-9]+(?:st|nd|rd|th)?", re.I)
VALID_END = re.compile(r"[.!?][\"'”’)]?$", re.U)
BAD_CHAR = re.compile(r"[\x00-\x1f\uFFFD]", re.U)
MAX_BUFFER = 25
MAX_CANDIDATES = 5


def sha256(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def forms_for(slot):
    forms = [slot["word"], *slot["aliases"], *[row["form"] for row in slot["relatedForms"]]]
    rule = slot.get("formRule", {})
    forms.extend(rule.get("posForms", {}).values())
    forms.extend(rule.get("abbreviations", []))
    forms.extend(rule.get("contextualForms", []))
    return sorted(set(forms), key=lambda word: (word.casefold() != slot["word"].casefold(), -len(word), word))


def extract(core_path, manifest_path, english_path, mandarin_path, links_path, output_path):
    core = json.loads(Path(core_path).read_text(encoding="utf-8"))
    manifest = json.loads(Path(manifest_path).read_text(encoding="utf-8"))["sources"]["tatoeba"]
    expected = (manifest["englishSha256"], manifest["mandarinSha256"], manifest["linksSha256"])
    actual = tuple(sha256(path) for path in (english_path, mandarin_path, links_path))
    if actual != expected:
        raise ValueError("Tatoeba snapshot SHA-256 mismatch")
    form_to_slot = {}
    for slot in core["entries"]:
        for form in forms_for(slot):
            normalized = form.casefold()
            owner = form_to_slot.get(normalized)
            if owner and owner != slot["entryId"]:
                raise ValueError(f"Form belongs to two curriculum slots: {form}")
            form_to_slot[normalized] = slot["entryId"]

    links = {}
    direct_link_rows = 0
    with bz2.open(links_path, "rt", encoding="utf-8") as source:
        for line in source:
            parts = line.rstrip("\r\n").split("\t")
            if len(parts) != 2 or not all(part.isdecimal() for part in parts):
                raise ValueError("Malformed Tatoeba direct link")
            english_id, mandarin_id = parts
            links.setdefault(english_id, set()).add(mandarin_id)
            direct_link_rows += 1
    retained = {slot["entryId"]: [] for slot in core["entries"]}
    linked_english = 0
    with bz2.open(english_path, "rt", encoding="utf-8") as source:
        for line in source:
            parts = line.rstrip("\r\n").split("\t", 2)
            if len(parts) != 3 or parts[0] not in links:
                continue
            english_id, language, sentence = parts
            if language != "eng":
                raise ValueError(f"Linked English ID has wrong language: {english_id}")
            linked_english += 1
            if not 12 <= len(sentence) <= 120 or BAD_CHAR.search(sentence) or not VALID_END.search(sentence):
                continue
            tokens = TOKEN.findall(sentence)
            if not 4 <= len(tokens) <= 16:
                continue
            if len(re.findall(r"[^\w\s.,!?;:'’\"“”()\-]", sentence)) > 3:
                continue
            hits = {}
            for token in tokens:
                for form in (token.casefold(), token.rstrip(".").casefold()):
                    slot_id = form_to_slot.get(form)
                    if slot_id:
                        hits.setdefault(slot_id, set()).add(form)
            for slot_id, forms in hits.items():
                rank = (len(tokens), len(sentence), int(english_id))
                bucket = retained[slot_id]
                bucket.append((rank, english_id, sentence, sorted(forms)))
                bucket.sort(key=lambda row: row[0])
                if len(bucket) > MAX_BUFFER:
                    bucket.pop()

    wanted_mandarin = {mandarin_id for bucket in retained.values() for _, english_id, _, _ in bucket for mandarin_id in links[english_id]}
    mandarin = {}
    with bz2.open(mandarin_path, "rt", encoding="utf-8") as source:
        for line in source:
            parts = line.rstrip("\r\n").split("\t", 2)
            if len(parts) != 3 or parts[0] not in wanted_mandarin:
                continue
            sentence_id, language, sentence = parts
            if language != "cmn":
                raise ValueError(f"Linked Mandarin ID has wrong language: {sentence_id}")
            mandarin[sentence_id] = sentence

    candidates = []
    for slot in core["entries"]:
        used_text = set()
        kept = 0
        for _, english_id, english, matched_forms in retained[slot["entryId"]]:
            if english in used_text:
                continue
            chinese_id = next((id_ for id_ in sorted(links[english_id], key=int) if mandarin.get(id_, "").strip()), None)
            if not chinese_id:
                continue
            used_text.add(english)
            candidates.append({
                "id": f"cand_{slot['entryId'][4:]}_{english_id}_{chinese_id}",
                "entryId": slot["entryId"],
                "englishSentenceId": english_id,
                "mandarinTranslationId": chinese_id,
                "english": english,
                "chinese": mandarin[chinese_id],
                "matchedForms": matched_forms,
                "source": "tatoeba",
                "snapshotDate": manifest["snapshotDateUtc"],
                "status": "unreviewed",
            })
            kept += 1
            if kept == MAX_CANDIDATES:
                break
    output = {
        "version": "core-example-candidates-v1",
        "source": "tatoeba",
        "snapshotDate": manifest["snapshotDateUtc"],
        "inputSha256": {"coreList": sha256(core_path), "english": actual[0], "mandarin": actual[1], "links": actual[2]},
        "directLinkRows": direct_link_rows,
        "uniqueLinkedEnglishIds": len(links),
        "linkedEnglishSentencesScanned": linked_english,
        "entries": candidates,
    }
    Path(output_path).write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return len(candidates)


if __name__ == "__main__":
    if len(sys.argv) != 7:
        raise SystemExit(__doc__)
    print(f"Extracted {extract(*sys.argv[1:])} unreviewed sentence pairs")
