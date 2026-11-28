"""Build a private local IMDb movie/series search index from official TSVs.

Usage: python scripts/build-imdb-index.py [--download] [--basics PATH] [--ratings PATH]
Output is gzip-compressed UTF-8 JSONL, one compact eight-element row per line:
[imdbId, primaryTitle, originalTitleOrEmpty, yearOrNull, kind, ratingOrNull, votes, genres]
Genres is a bitmask whose bit positions are listed in the manifest.
IMDb data is for personal/noncommercial use under its dataset terms.
"""
import argparse
import datetime
import gzip
import hashlib
import json
import pathlib
import urllib.request
from collections import Counter

PROJECT = pathlib.Path(__file__).resolve().parents[1]
ROOT = PROJECT / "build" / "imdb"
SOURCES = {
    "basics": "https://datasets.imdbws.com/title.basics.tsv.gz",
    "ratings": "https://datasets.imdbws.com/title.ratings.tsv.gz",
}
KINDS = {"movie": "movie", "tvMovie": "movie", "tvSeries": "tv", "tvMiniSeries": "tv"}
# Keep in sync with iwa/discovery.js; existing bit positions must never change.
GENRES = ["Action", "Adult", "Adventure", "Animation", "Biography", "Comedy", "Crime",
          "Documentary", "Drama", "Family", "Fantasy", "Film-Noir", "Game-Show", "History",
          "Horror", "Music", "Musical", "Mystery", "News", "Reality-TV", "Romance", "Sci-Fi",
          "Short", "Sport", "Talk-Show", "Thriller", "War", "Western"]
GENRE_BITS = {name: 1 << bit for bit, name in enumerate(GENRES)}


def digest(path):
    hasher = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            hasher.update(block)
    return hasher.hexdigest()


def records(path):
    with gzip.open(path, "rt", encoding="utf-8", newline="") as stream:
        header = next(stream).rstrip("\r\n").split("\t")
        for line in stream:
            fields = line.rstrip("\r\n").split("\t")
            if len(fields) != len(header):
                raise ValueError(f"Malformed TSV row in {path}: {fields[0]}")
            yield dict(zip(header, fields))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--basics", type=pathlib.Path, default=ROOT / "title.basics.tsv.gz")
    parser.add_argument("--ratings", type=pathlib.Path, default=ROOT / "title.ratings.tsv.gz")
    args = parser.parse_args()
    ROOT.mkdir(parents=True, exist_ok=True)
    if args.download:
        for name, path in [("basics", args.basics), ("ratings", args.ratings)]:
            path.parent.mkdir(parents=True, exist_ok=True)
            urllib.request.urlretrieve(SOURCES[name], path)
    ratings = {row["tconst"]: (float(row["averageRating"]), int(row["numVotes"]))
               for row in records(args.ratings)}
    output = PROJECT / "iwa" / "movie-index.json.gz"
    temporary = output.with_suffix(".tmp")
    counts = Counter()
    catalog_path = PROJECT / "iwa" / "catalog.json"
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    catalog_by_id = {item["imdbId"]: item for item in catalog}
    enriched = set()
    probes = {}
    probe_ids = {"tt0031381", "tt0050083", "tt0111161", "tt0068646", "tt4574334",
                 "tt11126994", "tt16419074", "tt1630029", "tt5950044", "tt3566834"}
    # Fixed gzip mtime makes identical source files produce identical output bytes.
    with temporary.open("wb") as raw:
        with gzip.GzipFile(filename="", mode="wb", fileobj=raw, compresslevel=6, mtime=0) as stream:
            for source in records(args.basics):
                if source["isAdult"] != "0" or source["titleType"] not in KINDS:
                    continue
                imdb_id = source["tconst"]
                name = source["primaryTitle"]
                original = source["originalTitle"]
                year = None if source["startYear"] == "\\N" else int(source["startYear"])
                kind = KINDS[source["titleType"]]
                rating, votes = ratings.get(imdb_id, (None, 0))
                genres = 0
                for genre in source["genres"].split(","):
                    if genre == "\\N":
                        continue
                    genres |= GENRE_BITS[genre]
                row = [imdb_id, name, "" if original in (name, "\\N") else original,
                       year, kind, rating, votes, genres]
                if imdb_id in catalog_by_id:
                    catalog_by_id[imdb_id]["genres"] = genres
                    enriched.add(imdb_id)
                stream.write((json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8"))
                counts["total"] += 1
                counts[kind] += 1
                counts[source["titleType"] + "Source"] += 1
                counts["rated" if rating is not None else "unrated"] += 1
                if year is None:
                    counts["unknownYear"] += 1
                if imdb_id in probe_ids:
                    probes[imdb_id] = row
    if enriched != set(catalog_by_id):
        raise ValueError(f"Provider catalog IDs missing from source: {set(catalog_by_id) - enriched}")
    temporary.replace(output)
    catalog_path.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    manifest = {
        "format": "gzip-jsonl", "schemaVersion": 2,
        "columns": ["imdbId", "name", "originalTitleOrEmpty", "year", "kind", "rating", "votes", "genres"],
        "genres": GENRES,
        "asOf": datetime.datetime.now(datetime.timezone.utc).date().isoformat(),
        "file": output.name, "compressedBytes": output.stat().st_size,
        "sha256": digest(output), "counts": dict(counts),
        "filter": {"isAdult": "0", "titleTypes": list(KINDS)},
        "sources": {name: {"url": SOURCES[name], "bytes": path.stat().st_size,
                           "sha256": digest(path)}
                    for name, path in [("basics", args.basics), ("ratings", args.ratings)]},
        "terms": "https://developer.imdb.com/non-commercial-datasets/",
        "probes": probes,
    }
    (ROOT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(manifest, ensure_ascii=False, indent=2), flush=True)


if __name__ == "__main__":
    main()
