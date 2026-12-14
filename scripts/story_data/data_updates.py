"""Fetch and validate GitHub story releases and check generated reading data."""

from http.client import HTTPException
from pathlib import Path
from tempfile import NamedTemporaryFile
from time import sleep, time
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
import hashlib
import json
import os
import re

from .data_store import read_json

REPOSITORY = "3aKHP/arknights-data-pipeline"
API = "https://api.github.com/repos/" + REPOSITORY
DOWNLOAD = "https://github.com/" + REPOSITORY + "/releases/download/"
JSON_LIMIT = 16 * 1024 * 1024
FETCH_ATTEMPTS = 3
MAX_RETRY_DELAY = 60
WINDOWS_BUSY_ERRORS = (5, 32, 33)


class UpdateError(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def _retry_delay(error, attempt):
    delay = 2**attempt
    if isinstance(error, HTTPError):
        headers = error.headers or {}
        limited = error.code == 429 or (
            error.code == 403
            and (headers.get("X-RateLimit-Remaining") == "0" or "Retry-After" in headers)
        )
        if not limited and error.code not in (500, 502, 503, 504):
            return None
        try:
            if "Retry-After" in headers:
                delay = max(delay, int(headers["Retry-After"]))
            elif limited and headers.get("X-RateLimit-Remaining") == "0":
                delay = max(delay, int(headers["X-RateLimit-Reset"]) - time() + 1)
            elif limited:
                delay = 60 * 2**attempt
        except (KeyError, ValueError):
            delay = 60 * 2**attempt if limited else delay
    # A long rate limit should fail visibly instead of tying up the scheduled job.
    return delay if delay <= MAX_RETRY_DELAY else None


def fetch_json(url):
    request = Request(
        url, headers={"User-Agent": "Terra-Records/0.1.0", "Accept": "application/json"}
    )
    token = os.environ.get("GITHUB_TOKEN")
    if token and url.startswith("https://api.github.com/"):
        # Release downloads redirect to asset hosts; never forward the API token.
        request.add_unredirected_header("Authorization", "Bearer " + token)
    for attempt in range(FETCH_ATTEMPTS):
        try:
            with urlopen(request, timeout=30) as response:
                payload = response.read(JSON_LIMIT + 1)
                if len(payload) > JSON_LIMIT:
                    raise UpdateError("发布信息过大，无法检查", 502)
                return json.loads(payload.decode("utf-8-sig"))
        except (HTTPError, URLError, TimeoutError, HTTPException) as error:
            delay = _retry_delay(error, attempt)
            if isinstance(error, HTTPError):
                error.close()
            if attempt < FETCH_ATTEMPTS - 1 and delay is not None:
                sleep(delay)
                continue
            if isinstance(error, HTTPError):
                message = (
                    f"GitHub 请求受限（HTTP {error.code}），请稍后重试"
                    if error.code in (403, 429)
                    else f"发布信息请求失败（HTTP {error.code}）"
                )
            else:
                message = "无法读取 GitHub 发布信息，请检查网络后重试"
            raise UpdateError(message, 502) from None
        except ValueError as error:
            if isinstance(error, UpdateError):
                raise
            raise UpdateError("无法读取 GitHub 发布信息，请检查网络后重试", 502) from None


def download_asset(asset, path, progress):
    expected = asset["size"]
    received = 0
    digest = hashlib.sha256()
    request = Request(asset["browser_download_url"], headers={"User-Agent": "Terra-Records/0.1.0"})
    with urlopen(request, timeout=90) as response, path.open("wb") as file:
        while True:
            chunk = response.read(1024 * 1024)
            if not chunk:
                break
            received += len(chunk)
            if received > expected:
                raise UpdateError("下载长度超过发布信息，更新已停止")
            file.write(chunk)
            digest.update(chunk)
            progress(received, expected)
    if received != expected:
        raise UpdateError("下载不完整，更新已停止")
    if asset.get("digest") and asset["digest"] != "sha256:" + digest.hexdigest():
        raise UpdateError("GitHub 下载校验失败，更新已停止")


def version_key(tag):
    match = re.search(r"(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})", tag)
    return tuple(map(int, match.groups())) if match else ()


def assets_for(release):
    if (
        release.get("draft")
        or release.get("prerelease")
        or not str(release.get("tag_name", "")).startswith("data-")
    ):
        raise UpdateError("该发布不是正式剧情数据包")
    assets = {
        asset["name"]: asset
        for asset in release.get("assets", [])
        if asset.get("name") in ("manifest.json", "zh_CN.zip")
    }
    if len(assets) != 2:
        raise UpdateError("发布包缺少 manifest.json 或 zh_CN.zip")
    for asset in assets.values():
        url = asset.get("browser_download_url", "")
        if (
            not url.startswith(DOWNLOAD)
            or "?" in url
            or "#" in url
            or "/" + release["tag_name"] + "/" not in url
        ):
            raise UpdateError("发布包下载地址不属于固定数据源")
        if type(asset.get("size")) is not int or not 0 < asset["size"] <= 2 * 1024**3:
            raise UpdateError("发布包大小无效或超过 2 GB 限制")
    return assets


def expected_zip(manifest):
    if manifest.get("contractVersion") != "prts-mcp-data/v1":
        raise UpdateError("此发布的数据格式暂不兼容，未更新")
    expected = manifest.get("assets", {}).get("zh_CN.zip", {})
    if (
        not re.fullmatch("[0-9a-f]{64}", str(expected.get("sha256", "")))
        or type(expected.get("size")) is not int
        or expected["size"] <= 0
    ):
        raise UpdateError("发布清单中的 ZIP 校验信息无效")
    return expected


def release_archive(release, get_json):
    assets = assets_for(release)
    manifest = get_json(assets["manifest.json"]["browser_download_url"])
    expected = expected_zip(manifest)
    archive = assets["zh_CN.zip"]
    if expected["size"] != archive["size"]:
        raise UpdateError("发布清单与 ZIP 长度不一致")
    if archive.get("digest") not in (None, "sha256:" + expected["sha256"]):
        raise UpdateError("发布清单与 ZIP 哈希不一致")
    return archive, manifest, expected


def validate_projection(path, snapshot_id):
    catalog = read_json(path / "catalog.json")
    records = read_json(path / "search.json")
    if (
        catalog.get("schemaVersion") != "source-reader/v1"
        or catalog["snapshot"]["id"] != snapshot_id
        or not catalog["chapters"]
        or not records
    ):
        raise UpdateError("重建后的资料库不完整，未切换")
    chapters = {chapter["id"]: chapter for chapter in catalog["chapters"]}
    for cid, meta in chapters.items():
        if not re.fullmatch("[0-9a-f]{24}", cid):
            raise UpdateError("篇章编号无效，未切换")
        document = read_json(path / "chapters" / (cid + ".json"))
        if document["meta"] != meta or len(document["lines"]) != meta["lineCount"]:
            raise UpdateError("篇章投影校验失败，未切换")
    for record in records:
        meta = chapters.get(record["chapter"])
        if (
            not meta
            or type(record["index"]) is not int
            or not 0 <= record["index"] < meta["lineCount"]
        ):
            raise UpdateError("全文索引定位无效，未切换")
    return {"chapters": len(chapters), "searchableLines": len(records)}


def replace_file(source, destination):
    for delay in (0.05, 0.1, None):
        try:
            os.replace(source, destination)
            return
        except PermissionError as error:
            if getattr(error, "winerror", None) not in WINDOWS_BUSY_ERRORS or delay is None:
                raise
            sleep(delay)


def write_snapshot(path, data):
    temporary = NamedTemporaryFile(
        mode="w", encoding="utf-8", newline="\n", dir=path.parent, delete=False
    )
    candidate = Path(temporary.name)
    try:
        with temporary:
            json.dump(data, temporary, ensure_ascii=False, indent=2)
            temporary.write("\n")
        replace_file(candidate, path)
    finally:
        candidate.unlink(missing_ok=True)


def report_update(result, title):
    details = json.dumps(result, ensure_ascii=False)
    print(details)
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            output.write(f"changed={str(result['changed']).lower()}\n")
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
            summary.write(f"{title}\n```json\n{details}\n```\n")
