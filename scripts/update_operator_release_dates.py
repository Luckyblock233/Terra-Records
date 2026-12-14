"""Refresh the tracked operator dates from PRTS Wiki's mainland release table."""

from collections import defaultdict
from datetime import date
from html import unescape
from urllib.parse import urlencode
import unicodedata

from story_data.data_store import ROOT, projection_dir, read_json
from story_data.data_updates import UpdateError, fetch_json, report_update, write_snapshot

API = "https://prts.wiki/api.php"
PAGE = "干员上线时间一览"
PAGE_SIZE = 500


def normalize_name(name):
    return " ".join(unicodedata.normalize("NFKC", unescape(name)).split())


def wiki_query(get_json, **params):
    url = f"{API}?{urlencode({'format': 'json', 'formatversion': 2, **params})}"
    try:
        payload = get_json(url)
    except UpdateError as error:
        raise UpdateError("无法读取 PRTS Wiki 实装日期表") from error
    if not isinstance(payload, dict) or "error" in payload:
        raise UpdateError("PRTS Wiki 实装日期接口返回错误")
    return payload


def wiki_dates(get_json):
    dates = defaultdict(set)
    # Keep the same 5,000-row range as the credited Wiki table, with smaller API pages.
    for offset in range(0, 5000, PAGE_SIZE):
        rows = wiki_query(
            get_json,
            action="cargoquery",
            tables="char_obtain,chara",
            fields="chara._pageName=name,char_obtain.cnOnlineTime=release_date",
            join_on="char_obtain._pageName=chara._pageName",
            order_by="char_obtain.cnOnlineTime ASC,chara.charIndex ASC,chara._pageName ASC",
            limit=PAGE_SIZE,
            offset=offset,
        ).get("cargoquery")
        if not isinstance(rows, list) or len(rows) > PAGE_SIZE:
            raise UpdateError("PRTS Wiki 实装日期表格式无效")
        for row in rows:
            record = row.get("title") if isinstance(row, dict) else None
            if not isinstance(record, dict) or not isinstance(record.get("name"), str):
                raise UpdateError("PRTS Wiki 实装日期条目缺少干员名称")
            name = normalize_name(record["name"])
            value = record.get("release_date")
            if value in (None, ""):
                continue
            try:
                release = date.fromisoformat(value[:10]).isoformat()
            except (TypeError, ValueError) as error:
                raise UpdateError("PRTS Wiki 国服实装日期格式无效") from error
            if name:
                dates[name].add(release)
        if len(rows) < PAGE_SIZE:
            if not dates:
                raise UpdateError("PRTS Wiki 实装日期表为空")
            return dates
    raise UpdateError("PRTS Wiki 实装日期表超过读取范围")


def matching_dates(operators, source):
    ids_by_name = defaultdict(set)
    for operator in operators:
        ids_by_name[normalize_name(operator["name"])].add(operator["id"])
    matched = {}
    for name, ids in ids_by_name.items():
        releases = source.get(name, ())
        if len(ids) == len(releases) == 1:
            matched[next(iter(ids))] = next(iter(releases))
    return matched


def update_release_dates(root=ROOT, get_json=fetch_json):
    path = root / "config/operator-release-dates.json"
    lock = read_json(root / "config/data-source.json")
    catalog = read_json(projection_dir(root) / "catalog.json")
    if catalog["snapshot"]["id"] != lock["sha256"]:
        raise UpdateError("干员目录与剧情数据锁不一致，请先运行 data:bootstrap")
    source = wiki_dates(get_json)
    matched = matching_dates(catalog["operators"], source)
    if not matched:
        raise UpdateError("PRTS Wiki 实装日期未匹配到目录中的干员")
    snapshot = read_json(path)
    prior = snapshot["dates"]
    updated = prior | matched
    changed = updated != prior
    if changed:
        page = wiki_query(get_json, action="parse", page=PAGE, prop="revid").get("parse")
        revision = page.get("revid") if isinstance(page, dict) else None
        if type(revision) is not int or revision <= 0:
            raise UpdateError("无法确认 PRTS Wiki 日期来源的页面修订号")
        write_snapshot(
            path, {**snapshot, "sourceRevision": revision, "dates": dict(sorted(updated.items()))}
        )
    return {
        "changed": changed,
        "sourceNames": len(source),
        "matched": len(matched),
        "added": len(matched.keys() - prior.keys()),
        "corrected": sum(matched[key] != prior[key] for key in matched.keys() & prior.keys()),
    }


if __name__ == "__main__":
    report_update(update_release_dates(), "干员实装日期检查结果")
