"""Shared paths, checksums and readers for generated data and legacy snapshots."""

from pathlib import Path
import hashlib
import json
import re

ROOT = Path(__file__).resolve().parents[2]
PROJECTION_DIR = Path("data/generated")
SNAPSHOT_DIR = Path("data/snapshots")
ACTIVE = ROOT / "data/active-reader.json"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def file_sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as file:
        while block := file.read(1024 * 1024):
            digest.update(block)
    return digest.hexdigest()


def projection_dir(root):
    current = root / PROJECTION_DIR
    legacy = root / "reader/data"
    if not (current / "catalog.json").is_file() and (legacy / "catalog.json").is_file():
        return legacy
    return current


def dataset_dir(snapshot=""):
    if not snapshot:
        if not ACTIVE.exists():
            return projection_dir(ROOT)
        snapshot = read_json(ACTIVE)["snapshotId"]
    if not isinstance(snapshot, str) or not re.fullmatch(r"[0-9a-f]{64}", snapshot):
        raise ValueError("数据快照编号无效")
    for snapshots in (ROOT / SNAPSHOT_DIR, ROOT / "reader/snapshots"):
        version = snapshots / snapshot
        if (version / "catalog.json").is_file():
            return version
    for directory in (ROOT / PROJECTION_DIR, ROOT / "reader/data"):
        catalog = directory / "catalog.json"
        if catalog.is_file() and read_json(catalog)["snapshot"]["id"] == snapshot:
            return directory
    raise ValueError("此数据快照不可用，请刷新阅读器")
