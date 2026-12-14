"""Download the pinned public data package and prepare a standalone reader checkout."""

from urllib.parse import quote
import argparse
import json

from story_data.data_store import PROJECTION_DIR, ROOT, file_sha256, read_json
from story_data.data_updates import (
    API,
    REPOSITORY,
    release_archive,
    replace_file,
    fetch_json,
    download_asset,
    UpdateError,
)
from prepare import build


def bootstrap(root=ROOT, download_only=False, get_json=fetch_json, download=download_asset):
    source = read_json(root / "config/data-source.json")
    if source["repository"] != REPOSITORY or source["asset"] != "zh_CN.zip":
        raise UpdateError(
            "Unsupported data source; update the adapter before changing repositories."
        )
    raw = root / "data/raw"
    raw.mkdir(parents=True, exist_ok=True)
    archive = raw / "zh_CN.zip"
    metadata = raw / "release.json"
    legacy = root / "release-latest.json"
    if not (
        archive.is_file()
        and (raw / "manifest.json").is_file()
        and (metadata.is_file() or legacy.is_file())
        and file_sha256(archive) == source["sha256"]
    ):
        release = get_json(API + "/releases/tags/" + quote(source["releaseTag"], safe=""))
        if release.get("tag_name") != source["releaseTag"]:
            raise UpdateError("Release tag mismatch")
        asset, manifest, expected = release_archive(release, get_json)
        if expected["sha256"] != source["sha256"]:
            raise UpdateError("Pinned source does not match the release manifest")
        temporary = raw / "zh_CN.zip.part"
        try:
            download(
                asset,
                temporary,
                lambda done, total: print(f"Download: {done}/{total} bytes", flush=True),
            )
            if (
                temporary.stat().st_size != expected["size"]
                or file_sha256(temporary) != source["sha256"]
            ):
                raise UpdateError("Downloaded package does not match the pinned SHA-256")
            replace_file(temporary, archive)
        finally:
            temporary.unlink(missing_ok=True)
        (raw / "manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False), encoding="utf-8"
        )
        metadata.write_text(json.dumps(release, ensure_ascii=False), encoding="utf-8")
    if not download_only:
        return build(
            raw=raw,
            out=root / PROJECTION_DIR,
            release_path=metadata if metadata.is_file() else legacy,
            reports=root / "data/reports",
        )
    return {"downloaded": True, "releaseTag": source["releaseTag"]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download-only", action="store_true")
    args = parser.parse_args()
    try:
        bootstrap(download_only=args.download_only)
    except (UpdateError, OSError, ValueError) as error:
        raise SystemExit(str(error)) from None
