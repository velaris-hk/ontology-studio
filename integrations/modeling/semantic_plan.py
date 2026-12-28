"""Order eligible experiments using aggregate, anonymous evidence only."""
import json
import sys
from pathlib import Path

from inference import generate_json


def main():
    manifest = json.load(sys.stdin)
    stats = Path(manifest["files"][0]["path"]).read_text(encoding="utf-8")
    result = generate_json(
        "Prioritize semantic experiments to close the listed metric gaps. "
        "Metrics are listed in order of urgency. Favor explicit corrections, "
        "larger samples and more than one language. Never invent a candidate. "
        'Return {"order":[1,2,3]} with every candidate number exactly once in priority order.',
        stats,
        max_tokens=96,
    )
    print(json.dumps(result["order"]))


if __name__ == "__main__":
    main()
