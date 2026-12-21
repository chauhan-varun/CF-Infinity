"""Builds the release zips from the last commit: python scripts/build-zips.py [output folder]

cf-infinity-v0.zip          Chrome and Edge: without background.scripts, which Chrome warns about
cf-infinity-v0-firefox.zip  Firefox: the manifest as it is in the repo
"""
import io, json, re, subprocess, sys, zipfile
from pathlib import Path

FILES = "manifest.json background.js styles.css Dexter.mp3 THIRD_PARTY_NOTICES.md icons offscreen popup settings src".split()
out = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
out.mkdir(parents=True, exist_ok=True)
data = subprocess.run(["git", "archive", "--format=zip", "HEAD", *FILES], capture_output=True, check=True).stdout
(out / "cf-infinity-v0-firefox.zip").write_bytes(data)

source = zipfile.ZipFile(io.BytesIO(data))
with zipfile.ZipFile(out / "cf-infinity-v0.zip", "w", zipfile.ZIP_DEFLATED) as chrome:
    for name in source.namelist():
        content = source.read(name)
        if name == "manifest.json":
            text = re.sub(r',\s*"scripts":\s*\[[^\]]*\]', "", content.decode("utf-8"), count=1)
            assert json.loads(text)["background"] == {"service_worker": "background.js"}
            content = text.encode("utf-8")
        chrome.writestr(name, content)
print(f"Wrote both zips to {out.resolve()}")
