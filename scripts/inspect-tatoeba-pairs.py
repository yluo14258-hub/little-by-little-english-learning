"""Inspect linked English/Mandarin Tatoeba sentences from one weekly export.

All inputs are official per-language .tsv.bz2 files from the same snapshot.
This prints candidates for editorial review; it never publishes or chooses a pair.
"""

import bz2
import json
import re
import sys


def candidates(english_path, chinese_path, links_path, terms, limit=5):
    patterns = {
        term: re.compile(r"(?<![A-Za-z])" + re.escape(term) + r"(?![A-Za-z])", re.IGNORECASE)
        for term in terms
    }
    english = {}
    by_term = {term: [] for term in terms}
    with bz2.open(english_path, "rt", encoding="utf-8") as source:
        for line in source:
            sentence_id, language, sentence = line.rstrip("\n").split("\t", 2)
            if language != "eng" or not 12 <= len(sentence) <= 100 or len(sentence.split()) > 16:
                continue
            matched = [term for term, pattern in patterns.items() if pattern.search(sentence)]
            if matched:
                english[sentence_id] = sentence
                for term in matched:
                    by_term[term].append(sentence_id)
    links = {}
    with bz2.open(links_path, "rt", encoding="utf-8") as source:
        for line in source:
            english_id, chinese_id = line.rstrip("\n").split("\t")
            if english_id in english:
                links.setdefault(english_id, []).append(chinese_id)
    wanted = {chinese_id for ids in links.values() for chinese_id in ids}
    chinese = {}
    with bz2.open(chinese_path, "rt", encoding="utf-8") as source:
        for line in source:
            sentence_id, language, sentence = line.rstrip("\n").split("\t", 2)
            if sentence_id in wanted and language == "cmn":
                chinese[sentence_id] = sentence
    result = {}
    for term, ids in by_term.items():
        pairs = [
            {"englishId": english_id, "chineseId": chinese_id,
             "english": english[english_id], "chinese": chinese[chinese_id]}
            for english_id in ids for chinese_id in links.get(english_id, []) if chinese_id in chinese
        ]
        pairs.sort(key=lambda pair: (len(pair["english"]), pair["englishId"], pair["chineseId"]))
        result[term] = pairs[:limit]
    return result


if __name__ == "__main__":
    if len(sys.argv) < 5:
        raise SystemExit("Usage: python3 scripts/inspect-tatoeba-pairs.py eng.bz2 cmn.bz2 eng-cmn-links.bz2 term [term ...]")
    print(json.dumps(candidates(*sys.argv[1:4], sys.argv[4:]), ensure_ascii=False, indent=2))
