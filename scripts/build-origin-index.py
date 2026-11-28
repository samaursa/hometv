"""Bundle Wikidata country-of-origin flags for IMDb film and series IDs.

Obtain TSV from QLever's Wikidata service using:
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
SELECT DISTINCT ?imdb ?code WHERE {
  ?item wdt:P345 ?imdb ; wdt:P495/wdt:P297 ?code .
  FILTER(STRSTARTS(?imdb, "tt"))
}
"""
import argparse
import gzip
import json
import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
IMDB = re.compile(r'"(tt[0-9]{7,12})"')
COUNTRY = re.compile(r'"([A-Z]{2})"')
# Keep the order in sync with the flags in iwa/regions.js.
COUNTRIES = [
    "US CA GB IE AU NZ AL AD AT BE BA BG BY CH CY CZ DE DK EE ES FI FR GR HR HU IS IT LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SK SM UA VA XK CS DD SU YU",
    "IN",
    "KR KP",
    "JP",
    "CN HK MO TW",
    "BN KH ID LA MY MM PH SG TH TL VN",
    "AR BO BR CL CO CR CU DO EC SV GT HN MX NI PA PY PE PR UY VE BZ GY SR HT JM BB BS TT AG DM GD KN LC VC",
    "BD BT LK MV NP PK",
    "AE AM AZ BH DZ EG GE IL IQ IR JO KW LB LY MA OM PS QA SA SD SY TN TR YE",
    "AO BF BI BJ BW CD CF CG CI CM CV DJ ER ET GA GH GM GN GQ GW KE KM LR LS MG ML MR MU MW MZ NA NE NG RW SC SL SN SO SS ST SZ TD TG TZ UG ZA ZM ZW",
]
BITS = {code: 1 << index for index, codes in enumerate(COUNTRIES) for code in codes.split()}
OTHER = 1 << len(COUNTRIES)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tsv", type=Path)
    args = parser.parse_args()
    masks = {}
    with args.tsv.open(encoding="utf-8-sig") as source:
        if next(source).strip() != "?imdb\t?code":
            raise ValueError("Expected IMDb ID and ISO country code columns")
        for line in source:
            imdb, code = line.rstrip("\r\n").split("\t")
            match, country = IMDB.fullmatch(imdb), COUNTRY.fullmatch(code)
            if not match or not country:
                continue
            key = match[1]
            masks[key] = masks.get(key, 0) | BITS.get(country[1], OTHER)
    counts = Counter()
    matched = {}
    with gzip.open(ROOT / "iwa" / "movie-index.json.gz", "rt", encoding="utf-8") as index:
        for line in index:
            title = json.loads(line)
            key, votes = title[0], title[6]
            mask = masks.get(key, 0)
            counts["index"] += 1
            if votes >= 1000:
                counts["popular"] += 1
                counts["popular_with_origin"] += bool(mask)
            if mask:
                matched[key[2:]] = mask
    if not matched or not counts["popular_with_origin"]:
        raise ValueError("No usable country-of-origin data")
    output = ROOT / "iwa" / "title-origins.json.gz"
    temporary = output.with_suffix(".tmp")
    temporary.write_bytes(gzip.compress(json.dumps(matched,separators=(",",":")).encode(),mtime=0))
    temporary.replace(output)
    print(json.dumps({**counts, "index_with_origin": len(matched), "bytes": output.stat().st_size}))


if __name__ == "__main__":
    main()
