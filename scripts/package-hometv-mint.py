"""Package an existing signed HomeTV bundle as one Mint installer."""

import argparse
import hashlib
import io
import tarfile
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    scripts = Path(__file__).resolve().parent

    with io.BytesIO() as archive:
        with tarfile.open(fileobj=archive, mode="w:gz") as payload:
            payload.add(args.bundle, arcname="HomeTV-Library.swbn", recursive=False)
            launcher = (scripts / "launch-library-mint.sh").read_text(encoding="utf-8").encode("utf-8")
            entry = tarfile.TarInfo("launch-library-mint.sh")
            entry.mode = 0o700
            entry.size = len(launcher)
            payload.addfile(entry, io.BytesIO(launcher))
        data = archive.getvalue()

    template = (scripts / "install-hometv-mint.sh").read_text(encoding="utf-8")
    header = template.replace("@PAYLOAD_SHA256@", hashlib.sha256(data).hexdigest())
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("wb") as package:
        package.write(header.encode("utf-8"))
        package.write(data)


if __name__ == "__main__":
    main()
