"""Project operator reading material from the same verified Chinese game tables as the story."""

from collections import defaultdict
import re

CHARACTER_TABLE = "gamedata/excel/character_table.json"
PATCH_TABLE = "gamedata/excel/char_patch_table.json"
HANDBOOK_TABLE = "gamedata/excel/handbook_info_table.json"
EQUIPMENT_TABLE = "gamedata/excel/uniequip_table.json"
FAVOR_TABLE = "gamedata/excel/favor_table.json"

PROFESSIONS = {
    "PIONEER": "先锋",
    "WARRIOR": "近卫",
    "TANK": "重装",
    "SNIPER": "狙击",
    "CASTER": "术师",
    "MEDIC": "医疗",
    "SUPPORT": "辅助",
    "SPECIAL": "特种",
}
ARCHIVE_FIELD = re.compile(r"^[ \t]*【(出身地|种族)】[ \t]*([^\r\n]+)", re.MULTILINE)


def source_pointer(table, *segments):
    pointer = "/".join(str(segment).replace("~", "~0").replace("/", "~1") for segment in segments)
    return f"zh_CN/{table}#/{pointer}"


def archive_unlock(entry):
    if entry.get("unLockString"):
        return entry["unLockString"]
    kind = entry.get("unLockType")
    param = str(entry.get("unLockParam") or "")
    if kind == "FAVOR" and param.isdecimal():
        return f"信赖达到 {param}%"
    levels = param.split(";")
    if kind == "AWAKE" and len(levels) == 2 and all(level.isdecimal() for level in levels):
        return f"精英化 {levels[0]} · 等级 {levels[1]}"
    return f"{kind} · {param}" if kind and kind != "DIRECT" and param else ""


def project_archive(books, form_ids):
    sections = []
    for form_id in form_ids:
        for section_index, section in enumerate(books.get(form_id, {}).get("storyTextAudio") or []):
            entries = []
            for entry_index, entry in enumerate(section.get("stories") or []):
                text = entry.get("storyText")
                if not isinstance(text, str) or not text.strip():
                    continue
                entries.append(
                    {
                        "text": text,
                        "unlock": archive_unlock(entry),
                        "forms": entry.get("patchIdList")
                        or ([form_id] if form_id != form_ids[0] else []),
                        "pointer": source_pointer(
                            HANDBOOK_TABLE,
                            "handbookDict",
                            form_id,
                            "storyTextAudio",
                            section_index,
                            "stories",
                            entry_index,
                            "storyText",
                        ),
                    }
                )
            if entries:
                sections.append({"title": section.get("storyTitle") or "档案", "entries": entries})
    return sections


def project_modules(equipment, favor):
    by_form = defaultdict(list)
    missions = equipment.get("missionList") or {}
    source = equipment.get("equipDict") or {}
    favor_percent = {
        row["favorPoint"]: row["percent"]
        for frame in favor.get("favorFrames") or []
        if (row := frame.get("data")) and "favorPoint" in row and "percent" in row
    }
    for module_id, module in sorted(
        source.items(), key=lambda pair: (pair[1].get("charEquipOrder") or 0, pair[0])
    ):
        text = module.get("uniEquipDesc")
        form_id = module.get("tmplId") or module.get("charId")
        if module.get("type") != "ADVANCED" or not form_id:
            continue
        if not isinstance(text, str) or not text.strip():
            continue
        requirements = []
        phase = module.get("unlockEvolvePhase")
        if isinstance(phase, str) and re.fullmatch(r"PHASE_\d+", phase):
            requirements.append(f"精英化 {phase.removeprefix('PHASE_')}")
        level = module.get("unlockLevel")
        if type(level) is int and level > 0:
            requirements.append(f"等级 {level}")
        unlock = [" · ".join(requirements)] if requirements else []
        for mission_id in module.get("missionList") or []:
            mission = missions.get(mission_id, {}).get("desc")
            if mission:
                unlock.append(mission)
        favor_by_level = module.get("unlockFavors")
        if isinstance(favor_by_level, dict):
            for module_level, points in sorted(favor_by_level.items()):
                if type(points) is not int or points <= 0:
                    continue
                percent = favor_percent.get(points)
                trust = f"信赖达到 {percent}%" if percent is not None else f"信赖值达到 {points}"
                unlock.append(f"模组 {module_level} 级 · {trust}")
        by_form[form_id].append(
            {
                "id": module_id,
                "name": module.get("uniEquipName") or module_id,
                "text": text,
                "formId": form_id,
                "unlock": "\n".join(unlock),
                "pointer": source_pointer(EQUIPMENT_TABLE, "equipDict", module_id, "uniEquipDesc"),
            }
        )
    return by_form


def project_record_chapters(books, form_ids, chapters_by_key):
    chapter_ids = {}
    for form_id in form_ids:
        for record in books.get(form_id, {}).get("handbookAvgList") or []:
            for episode in record.get("avgList") or []:
                key = (episode.get("storyTxt") or "").casefold()
                if chapter_id := chapters_by_key.get(key):
                    chapter_ids[chapter_id] = None
    return list(chapter_ids)


def archive_tags(archive):
    birthplaces, races = [], []
    for section in archive:
        if section["title"] != "基础档案":
            continue
        for entry in section["entries"]:
            for field, value in ARCHIVE_FIELD.findall(entry["text"]):
                if field == "种族":
                    races.extend(part.strip() for part in re.split(r"[/／]", value))
                else:
                    birthplaces.append(value.strip())
    return {
        "birthplaces": list(dict.fromkeys(filter(None, birthplaces))),
        "races": list(dict.fromkeys(filter(None, races))),
    }


def add_story_events(operators, chapters):
    names = defaultdict(set)
    records = set()
    for operator in operators:
        records.update(operator["recordChapters"])
        for name in operator["names"]:
            names[name].add(operator["id"])
    events_by_operator = defaultdict(set)
    for chapter in chapters:
        if chapter["id"] in records:
            continue
        for name in chapter["speakers"]:
            owners = names.get(name)
            if owners and len(owners) == 1:
                events_by_operator[next(iter(owners))].add(chapter["eventId"])
    for operator in operators:
        operator["storyEvents"] = sorted(events_by_operator[operator["id"]])


def project_operators(characters, patches, handbook, equipment, favor=None, *, chapters=()):
    books = handbook.get("handbookDict") or {}
    forms = characters | (patches.get("patchChars") or {})
    patch_info = patches.get("infos") or {}
    form_labels = patches.get("patchDetailInfoList") or {}
    known_templates = {
        operator_id: [
            form_id
            for form_id in (info.get("tmplIds") or [])
            if form_id != operator_id and form_id in forms
        ]
        for operator_id, info in patch_info.items()
        if operator_id in characters
    }
    linked_forms = {form_id for templates in known_templates.values() for form_id in templates}
    modules_by_form = project_modules(equipment, favor or {})
    chapters_by_key = {chapter["key"].casefold(): chapter["id"] for chapter in chapters}
    summaries, profiles = [], []
    for operator_id, character in characters.items():
        name = character.get("name")
        if (
            operator_id in linked_forms
            or not re.fullmatch(r"char_[0-9a-zA-Z_]+", operator_id)
            or not isinstance(name, str)
            or not name.strip()
        ):
            continue
        form_ids = list(dict.fromkeys([operator_id, *known_templates.get(operator_id, [])]))
        archive = project_archive(books, form_ids)
        modules = [module for form_id in form_ids for module in modules_by_form.get(form_id, [])]
        record_chapters = project_record_chapters(books, form_ids, chapters_by_key)
        appellation = character.get("appellation")
        appellation = appellation if isinstance(appellation, str) else ""
        if not archive and not modules and not record_chapters:
            continue
        source_names = [name]
        labeled_forms = []
        professions = {}
        for form_id in form_ids:
            form_name = forms[form_id].get("name")
            if profession := PROFESSIONS.get(forms[form_id].get("profession")):
                professions[profession] = None
            for source_name in [form_name, forms[form_id].get("appellation")]:
                if isinstance(source_name, str) and source_name.strip():
                    source_names.append(source_name)
            labeled_forms.append(
                {
                    "id": form_id,
                    "name": form_labels.get(form_id, {}).get("infoParam") or form_name or name,
                }
            )
        summaries.append(
            {
                "id": operator_id,
                "name": name,
                "appellation": appellation,
                "names": list(dict.fromkeys(source_names)),
                "hasArchive": bool(archive),
                "hasModules": bool(modules),
                "recordChapters": record_chapters,
                "professions": list(professions),
                **archive_tags(archive),
            }
        )
        profiles.append(
            {
                "id": operator_id,
                "name": name,
                "appellation": appellation,
                "forms": labeled_forms,
                "archive": archive,
                "modules": modules,
            }
        )
    add_story_events(summaries, chapters)
    return summaries, profiles
