"""Count annotated value + unit mentions in the retail transcripts, independent of WER."""

import json
import re
import sys
import unicodedata
from pathlib import Path

# Alternative spellings of the same spoken number. Do not credit a missing unit.
VALUES = {
    "one": "एक|1", "two": "दो|2", "five": "पाँच|पांच|5", "eight": "आठ|8",
    "ten": "दस|10", "twelve": "बारह|बारा|12", "twenty": "बीस|20",
    "thirty": "तीस|30", "forty": "चालीस|चालिस|40", "fifty": "पचास|50",
    "ninety": "नब्बे|90", "200": "दो सौ|200", "500": "पाँच सौ|पांच सौ|500",
    "1000": "एक हज़ार|एक हजार|1000", "1200": "बारह सौ|बारा सौ|1200",
}
UNITS = {"amount": "रुपया|रुपये|रुपए|रूपए|रुपे|रुपै|rupees",
         "kg": "किलो|किलों|kg", "litre": "लीटर|लिटर|लितर|liter|litre",
         "packet": "पैकिट|पैकेट|packet"}
CASES = {
    "03-2308": "fifty:kg two:amount", "03-4617": "1200:amount", "00-0827": "forty:amount",
    "01-3869": "eight:kg", "00-0123": "fifty:amount forty:amount", "03-0178": "twenty:amount",
    "03-0860": "twenty:amount", "01-2328": "ten:kg", "01-3669": "forty:amount two:kg",
    "00-4573": "five:amount", "01-1739": "one:litre fifty:amount", "01-1517": "fifty:amount",
    "01-2809": "ten:packet five:packet", "00-2453": "two:kg", "03-2426": "ninety:amount",
    "01-4154": "twelve:amount", "03-0074": "one:kg",
    "00-0736": "1000:amount 500:amount", "02-1910": "one:kg", "02-2425": "200:amount",
    "02-3044": "ten:kg", "02-3065": "twenty:amount", "02-3159": "thirty:kg",
    "04-0264": "twenty:amount", "04-0268": "one:kg", "04-4982": "one:kg"
}


def score(directory):
    rows = {r["id"]: r for group in ("retail", "counter")
            for r in json.loads((directory / f"test-{group}.json").read_text(encoding="utf8"))}
    counts = {"amount": [0, 0], "quantity": [0, 0]}
    for key, annotations in CASES.items():
        for pair in annotations.split():
            number, unit = pair.split(":")
            pattern = rf"(?:^|\s)(?:{VALUES[number]})\s*(?:{UNITS[unit]})(?=$|[\s,.।?!])"
            def found(field):
                text = unicodedata.normalize("NFC", rows[key][field]).translate(str.maketrans("०१२३४५६७८९", "0123456789"))
                return bool(re.search(pattern, text, re.I))
            assert found("text"), (key, pair)
            counter = counts["amount" if unit == "amount" else "quantity"]
            counter[0] += found("prediction")
            counter[1] += 1
    print(directory, counts)


if __name__ == "__main__":
    for folder in sys.argv[1:]:
        score(Path(folder))
