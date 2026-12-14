"""Build a source-preserving reading projection from the pinned Release ZIP. No LLM."""

import collections
import hashlib
import json
import zipfile

from story_data.chronology import chapter_chronology
from story_data.data_store import PROJECTION_DIR, ROOT, file_sha256, read_json
from story_data.operator_profiles import (
    CHARACTER_TABLE,
    EQUIPMENT_TABLE,
    FAVOR_TABLE,
    HANDBOOK_TABLE,
    PATCH_TABLE,
    project_operators,
)

RAW = ROOT / "data/raw"
OUT = ROOT / PROJECTION_DIR

# These mainline sets use a retro ID in the storyline table instead of their catalog event ID.
MAINLINE_RETRO_EVENTS = {
    "permanent_main_1_Dissociative_Recombination": "main_15",
    "permanent_main_2_Abnormal_Spectrum": "main_16",
    "permanent_main_3_One_Day_More": "main_17",
}


def dump(path, value, *, indent=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(
            value,
            ensure_ascii=False,
            indent=indent,
            separators=(",", ":") if indent is None else None,
        ),
        encoding="utf-8",
    )


def digest(data):
    return hashlib.sha256(data).hexdigest()


def project_line(line, index):
    attrs = line.get("attributes") or {}
    prop = str(line.get("prop") or "")
    lower = prop.lower()
    text = attrs.get("content", attrs.get("text", ""))
    if not isinstance(text, str):
        text = str(text)
    kind = (
        "choice"
        if lower == "decision"
        else "branch"
        if lower == "predicate"
        else "dialogue"
        if lower == "name" and attrs.get("name")
        else "narration"
        if lower == "name"
        else "text"
        if text
        else "command"
    )
    return {
        "index": index,
        "sourceId": line.get("id"),
        "pointer": f"/storyList/{index}",
        "kind": kind,
        "speaker": str(attrs.get("name") or "") if lower == "name" else "",
        "text": text,
        "raw": line,
    }


def project_storylines(stage, retro, events, chapters):
    readable_events = {chapter["eventId"] for chapter in chapters}
    story_sets = stage.get("storylineStorySets") or {}
    retro_acts = retro.get("retroActList") or {}
    storylines = []
    for line in sorted((stage.get("storylines") or {}).values(), key=lambda line: line["sortId"]):
        locations = []
        entries = (line.get("locations") or {}).values()
        for location in sorted(entries, key=lambda item: item["sortId"]):
            location_id = location["locationId"]
            location_type = location["locationType"]
            story_set_id = location.get("relevantStorySetId")
            story_set = story_sets.get(story_set_id, {})
            mainline = story_set.get("mainlineData") or {}
            retro_id = mainline.get("retroId")
            candidates = (
                mainline.get("zoneId"),
                MAINLINE_RETRO_EVENTS.get(retro_id),
                story_set.get("relevantActivityId"),
            )
            event_id = next((eid for eid in candidates if eid in readable_events), None)
            split_name = (location.get("mainlineSplitData") or {}).get("subName")
            if location_type == "MAINLINE_SPLIT":
                event_id = None
            name = (
                split_name
                or events.get(event_id, {}).get("name")
                or retro_acts.get(retro_id, {}).get("name")
                or next((events[eid]["name"] for eid in candidates if eid in events), None)
                or story_set_id
                or location_id
            )
            locations.append(
                {
                    "id": location_id,
                    "type": location_type,
                    "name": name,
                    "storySetId": story_set_id,
                    "eventId": event_id,
                }
            )
        storylines.append(
            {"id": line["storylineId"], "name": line["storylineName"], "locations": locations}
        )
    return storylines


def build(*, raw=RAW, out=OUT, release_path=None, reports=ROOT / "data/reports"):
    release_path = release_path or (
        raw / "release.json" if (raw / "release.json").exists() else ROOT / "release-latest.json"
    )
    manifest = read_json(raw / "manifest.json")
    archive = raw / "zh_CN.zip"
    actual = file_sha256(archive)
    expected = manifest["assets"]["zh_CN.zip"]
    if actual != expected["sha256"] or archive.stat().st_size != expected["size"]:
        raise ValueError("Release ZIP size or SHA-256 mismatch")
    release = read_json(release_path)
    asset = next(a for a in release["assets"] if a["name"] == "zh_CN.zip")
    if asset.get("digest") and asset["digest"] != "sha256:" + actual:
        raise ValueError("GitHub asset digest mismatch")
    chapters, events, search = [], {}, []
    chronology = []
    reviewed_dates = collections.defaultdict(list)
    for item in read_json(ROOT / "config/story-chronology.json"):
        reviewed_dates[item["chapter"]].append(item)
    props, kinds, top_fields, line_fields, attr_fields = [collections.Counter() for _ in range(5)]
    figure_usage = collections.Counter()
    collisions = []
    with zipfile.ZipFile(archive) as z:
        members = z.namelist()

        def load(name, default=None):
            full = "zh_CN/" + name
            return json.loads(z.read(full)) if full in members else default

        review = load("gamedata/excel/story_review_table.json", {})
        supplement = load("story_supplement.json", {})
        summaries = load("summaries.json", {})
        folded_summaries = {}
        for name, value in summaries.items():
            folded_summaries.setdefault(name.casefold(), value)
        event_summaries = load("event_summaries.json", {})
        refs = {}
        for eid, event in review.items():
            events[eid] = {
                "id": eid,
                "name": event["name"],
                "type": event["entryType"],
                "startTime": event.get("startTime"),
                "raw": event,
                "summary": event_summaries.get(eid),
            }
            for ch in event.get("infoUnlockDatas", []):
                key = ch.get("storyTxt", "").casefold()
                if key:
                    refs.setdefault(key, []).append(
                        {
                            "eventId": eid,
                            "sort": ch.get("storySort"),
                            "origin": "story_review_table",
                            "raw": ch,
                        }
                    )
        for event in supplement.get("events", []):
            eid = event["event_id"]
            events[eid] = {
                "id": eid,
                "name": event["name"],
                "type": event["entry_type"],
                "startTime": None,
                "raw": event,
                "summary": event_summaries.get(eid),
            }
            for ch in event["chapters"]:
                refs.setdefault(ch["key"].casefold(), []).append(
                    {"eventId": eid, "sort": ch["sort"], "origin": "story_supplement", "raw": ch}
                )
        paths = sorted(n for n in members if "/gamedata/story/" in n and n.endswith(".json"))
        excluded = []
        seen = set()
        for path in paths:
            payload = z.read(path)
            doc = json.loads(payload)
            if not isinstance(doc, dict) or not isinstance(doc.get("storyList"), list):
                excluded.append(path)
                continue
            key = path.split("/gamedata/story/", 1)[1][:-5]
            folded_key = key.casefold()
            if folded_key in seen:
                collisions.append(key)
            seen.add(folded_key)
            links = refs.get(folded_key, [])
            # Hash actual member path, not a guessed semantic identity.
            cid = digest(path.encode())[:24]
            eid = doc.get("eventid") or "extra"
            if eid not in events:
                events[eid] = {
                    "id": eid,
                    "name": doc.get("eventName") or "其他 / 补充剧情",
                    "type": doc.get("entryType") or "EXTRA",
                    "startTime": None,
                    "raw": {},
                    "summary": event_summaries.get(eid),
                }
            lines = [project_line(line, i) for i, line in enumerate(doc["storyList"])]
            chronology.extend(chapter_chronology(cid, lines, reviewed_dates.get(key, ())))
            info = {
                "id": cid,
                "key": key,
                "eventId": eid,
                "title": doc.get("storyName") or key,
                "code": doc.get("storyCode") or "",
                "tag": doc.get("avgTag") or "",
                "type": doc.get("entryType") or "EXTRA",
                "sort": next((r["sort"] for r in links if r["eventId"] == eid), None),
                "member": path,
                "sha256": digest(payload),
                "refs": links,
                "speakers": sorted({line["speaker"] for line in lines if line["speaker"]}),
                "lineCount": len(lines),
                "textCount": sum(bool(line["text"]) for line in lines),
                "optionTrace": doc.get("OPTIONTRACE"),
                "hasChoices": any(line["kind"] == "choice" for line in lines),
            }
            chapters.append(info)
            summary = summaries.get(key)
            if summary is None:
                summary = folded_summaries.get(folded_key)
            dump(
                out / "chapters" / (cid + ".json"),
                {
                    "meta": info,
                    "brief": doc.get("storyInfo") or "",
                    "summary": summary,
                    "lines": lines,
                    "raw": doc,
                },
            )
            top_fields.update(doc.keys())
            for line in lines:
                raw = line["raw"]
                if isinstance(raw.get("figure_art"), str) and raw["figure_art"]:
                    figure_usage[raw["figure_art"]] += 1
                props[str(raw.get("prop"))] += 1
                kinds[line["kind"]] += 1
                line_fields.update(raw.keys())
                attr_fields.update((raw.get("attributes") or {}).keys())
                searchable = line["text"]
                if line["kind"] == "choice":
                    searchable += " " + str((raw.get("attributes") or {}).get("options", ""))
                if searchable:
                    search.append(
                        {
                            "chapter": cid,
                            "index": line["index"],
                            "speaker": line["speaker"],
                            "text": searchable,
                        }
                    )
        storylines = project_storylines(
            load("gamedata/excel/stage_table.json", {}) or {},
            load("gamedata/excel/retro_table.json", {}) or {},
            events,
            chapters,
        )
        operators, profiles = project_operators(
            load(CHARACTER_TABLE, {}) or {},
            load(PATCH_TABLE, {}) or {},
            load(HANDBOOK_TABLE, {}) or {},
            load(EQUIPMENT_TABLE, {}) or {},
            load(FAVOR_TABLE, {}) or {},
            chapters=chapters,
        )
        for profile in profiles:
            dump(out / "operators" / (profile["id"] + ".json"), profile)
        missing = [k for k in refs if k not in seen]
        txt_paths = [n for n in members if n.endswith(".txt")]
        inventory = {
            "zipMembers": len(members),
            "storyJsonMembers": len(paths),
            "excludedStoryJson": excluded,
            "txtMemberPaths": txt_paths,
            "txtMembers": len(txt_paths),
            "excelMembers": sum("/excel/" in n for n in members),
            "reviewEvents": len(review),
            "supplementEvents": len(supplement.get("events", [])),
            "supplementChapters": sum(len(e["chapters"]) for e in supplement.get("events", [])),
            "unmatchedReferences": missing,
            "caseCollisions": collisions,
            "chapterFields": dict(top_fields),
            "lineFields": dict(line_fields),
            "attributeFields": dict(attr_fields),
            "props": dict(props),
            "kinds": dict(kinds),
            "entryTypes": dict(collections.Counter(c["type"] for c in chapters)),
            "chaptersWithoutCatalogRef": sum(not c["refs"] for c in chapters),
            "optionTraceFalse": sum(c["optionTrace"] is False for c in chapters),
        }
    # Keep only reading identity and release details needed by the application.
    # The raw manifest and release metadata retain full build provenance.
    snapshot = {
        "id": actual,
        "releaseTag": release["tag_name"],
        "releaseUrl": release["html_url"],
        "publishedAt": release["published_at"],
    }
    # Sort only by source-provided order within an event. Unknown sort follows known sort.
    chapters.sort(key=lambda c: (c["eventId"], c["sort"] is None, c["sort"] or 0, c["key"]))
    dump(
        out / "catalog.json",
        {
            "schemaVersion": "source-reader/v1",
            "snapshot": snapshot,
            "events": list(events.values()),
            "chapters": chapters,
            "chronology": chronology,
            "storylines": storylines,
            "operators": operators,
            "inventory": inventory,
        },
    )
    dump(out / "search.json", search)
    dump(out / "figure-usage.json", dict(figure_usage))
    (out / "story-music.json").unlink(missing_ok=True)
    dump(reports / "source-inventory.json", inventory, indent=2)
    dump(reports / "source-lock.json", snapshot, indent=2)
    result = {
        "chapters": len(chapters),
        "events": len(events),
        "searchableLines": len(search),
        "missingRefs": len(missing),
        "zipVerified": True,
    }
    print(json.dumps(result))
    return result


if __name__ == "__main__":
    build()
