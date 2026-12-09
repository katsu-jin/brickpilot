"""Download and unpack the LDraw complete parts library into design/ldraw/ (gitignored).
Idempotent: does nothing if design/ldraw/ldraw/parts already exists. Source: library.ldraw.org."""

import os
import sys
import urllib.request
import zipfile

URL = "https://library.ldraw.org/library/updates/complete.zip"
DEST = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "design", "ldraw"))


def main():
    if os.path.isdir(os.path.join(DEST, "ldraw", "parts")):
        print("LDraw library already present:", os.path.join(DEST, "ldraw"))
        return 0
    os.makedirs(DEST, exist_ok=True)
    zpath = os.path.join(DEST, "complete.zip")
    print("downloading", URL)
    urllib.request.urlretrieve(URL, zpath)
    with zipfile.ZipFile(zpath) as z:
        z.extractall(DEST)
    os.remove(zpath)
    print("unpacked to", os.path.join(DEST, "ldraw"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
