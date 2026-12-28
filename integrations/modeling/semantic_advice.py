"""Rank a short, tenant-scoped list of labels using the locally installed model."""
import json
import sys
from pathlib import Path

from inference import generate_json


def main():
    manifest = json.load(sys.stdin)
    data = json.loads(Path(manifest["files"][0]["path"]).read_text(encoding="utf-8"))
    choices = []
    for phrase in data["phrases"]:
        try:
            result = generate_json(
                'Choose the glossary entry that means the same as the business phrase. '
                'Options are [number, Chinese name, English name]. Consider synonyms in both languages. '
                'Return {"choice": number}. Use 0 for unrelated or ambiguous phrases.',
                json.dumps({"phrase": phrase, "options": data["options"]}, ensure_ascii=False),
                max_tokens=64,
            )
            index = result["choice"]
            choices.append(index if type(index) is int and 0 < index <= len(data["options"]) else 0)
        except (ValueError, KeyError, TypeError):
            choices.append(0)
    print(json.dumps(choices))


if __name__ == "__main__":
    main()
