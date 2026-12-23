from pathlib import Path
from unittest import TestCase
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from story_data.operator_profiles import project_operators


class OperatorProfilesTests(TestCase):
    def test_preserves_source_identity_forms_conditions_and_text(self):
        base = "char_001_test"
        form = "char_1001_test"
        duplicate = "char_002_test"
        characters = {
            base: {"name": "测试", "appellation": "Test"},
            duplicate: {"name": "测试", "appellation": "Other"},
            "npc_003_test": {"name": "某人"},
        }
        patches = {
            "infos": {base: {"tmplIds": [base, form]}},
            "patchChars": {form: {"name": "测试"}},
            "patchDetailInfoList": {base: {"infoParam": "术师"}, form: {"infoParam": "近卫"}},
        }
        section = {
            "storyTitle": "履历",
            "stories": [
                {"storyText": "一段\n原文<保留>", "unLockType": "FAVOR", "unLockParam": "50"},
                {
                    "storyText": "第二形态的经历",
                    "unLockString": "？？？？？",
                    "patchIdList": [form],
                },
            ],
        }
        handbook = {
            "handbookDict": {
                base: {"infoName": "Unknown", "storyTextAudio": [section]},
                duplicate: {"storyTextAudio": [section]},
                "npc_003_test": {"storyTextAudio": [section]},
            }
        }
        equipment = {
            "equipDict": {
                "initial": {"type": "INITIAL", "charId": base, "uniEquipDesc": "初始证章"},
                "advanced": {
                    "type": "ADVANCED",
                    "charId": base,
                    "tmplId": form,
                    "uniEquipName": "模组",
                    "uniEquipDesc": "模组原文",
                    "unlockEvolvePhase": "PHASE_2",
                    "unlockLevel": 50,
                    "unlockFavors": {"1": 0, "2": 2732, "3": 10070},
                    "missionList": ["example_mission"],
                },
            },
            "missionList": {"example_mission": {"desc": "完成指定任务"}},
        }
        favor = {
            "favorFrames": [
                {"data": {"favorPoint": 2732, "percent": 50}},
                {"data": {"favorPoint": 10070, "percent": 100}},
            ]
        }
        summaries, profiles = project_operators(characters, patches, handbook, equipment, favor)
        self.assertEqual([item["id"] for item in summaries], [base, duplicate])
        self.assertEqual(summaries[0]["names"], ["测试", "Test"])
        self.assertEqual(summaries[1]["names"], ["测试", "Other"])
        self.assertEqual(summaries[0]["appellation"], "Test")
        self.assertEqual(summaries[1]["appellation"], "Other")
        self.assertEqual(profiles[0]["appellation"], "Test")
        self.assertFalse(summaries[1]["hasModules"])
        self.assertEqual(
            profiles[0]["forms"], [{"id": base, "name": "术师"}, {"id": form, "name": "近卫"}]
        )
        first, second = profiles[0]["archive"][0]["entries"]
        self.assertEqual(first["text"], section["stories"][0]["storyText"])
        self.assertEqual(first["unlock"], "信赖达到 50%")
        self.assertTrue(
            first["pointer"].endswith(f"#/handbookDict/{base}/storyTextAudio/0/stories/0/storyText")
        )
        self.assertEqual(second["forms"], [form])
        self.assertEqual(second["unlock"], "？？？？？")
        self.assertEqual(
            profiles[0]["modules"],
            [
                {
                    "id": "advanced",
                    "name": "模组",
                    "text": "模组原文",
                    "formId": form,
                    "unlock": "精英化 2 · 等级 50\n完成指定任务\n模组 2 级 · 信赖达到 50%\n模组 3 级 · 信赖达到 100%",
                    "pointer": "zh_CN/gamedata/excel/uniequip_table.json#/equipDict/advanced/uniEquipDesc",
                }
            ],
        )

    def test_old_packs_without_profile_tables_have_an_empty_projection(self):
        self.assertEqual(project_operators({}, {}, {}, {}), ([], []))

    def test_projects_book_links_and_filter_tags_from_source_identity(self):
        base, form, other = "char_001_test", "char_1001_test", "char_002_test"
        characters = {
            base: {"name": "澄", "appellation": "Shared", "profession": "CASTER"},
            other: {"name": "平", "appellation": "Shared", "profession": "TANK"},
        }
        patches = {
            "infos": {base: {"tmplIds": [base, form]}},
            "patchChars": {form: {"name": "澄", "profession": "WARRIOR"}},
        }
        handbook = {
            "handbookDict": {
                base: {
                    "storyTextAudio": [
                        {
                            "storyTitle": "基础档案",
                            "stories": [
                                {"storyText": "【出身地】雷姆必拓\n【种族】卡特斯／奇美拉"}
                            ],
                        }
                    ],
                    "handbookAvgList": [
                        {"avgList": [{"storyTxt": "OBT/Memory/First"}, {"storyTxt": "absent"}]}
                    ],
                },
                form: {
                    "handbookAvgList": [
                        {
                            "avgList": [
                                {"storyTxt": "obt/memory/first"},
                                {"storyTxt": "obt/memory/second"},
                            ]
                        }
                    ]
                },
                other: {"handbookAvgList": [{"avgList": [{"storyTxt": "obt/memory/third"}]}]},
            }
        }
        chapters = [
            {"id": "one", "key": "obt/memory/first", "eventId": "own-record", "speakers": ["澄"]},
            {"id": "two", "key": "obt/memory/second", "eventId": "own-record", "speakers": ["澄"]},
            {"id": "three", "key": "obt/memory/third", "eventId": "record", "speakers": ["平"]},
            {"id": "four", "key": "act/one", "eventId": "activity", "speakers": ["Shared", "澄"]},
            {"id": "five", "key": "act/two", "eventId": "ambiguous", "speakers": ["Shared"]},
        ]

        summaries, _ = project_operators(characters, patches, handbook, {}, chapters=chapters)
        primary, records_only = summaries
        self.assertEqual(primary["recordChapters"], ["one", "two"])
        self.assertEqual(primary["professions"], ["术师", "近卫"])
        self.assertEqual(primary["birthplaces"], ["雷姆必拓"])
        self.assertEqual(primary["races"], ["卡特斯", "奇美拉"])
        self.assertEqual(primary["storyEvents"], ["activity"])
        self.assertEqual(records_only["recordChapters"], ["three"])
        self.assertEqual(records_only["storyEvents"], [])
        self.assertFalse(records_only["hasArchive"])

    def test_preserves_appellation_spelling_quotes_accents_and_duplicate_names(self):
        source_names = [
            ("char_001_test", "正义骑士号", '"Justice Knight"'),
            ("char_002_test", "盟约·辅助干员", "Alliance/Supportive Opertator"),
            ("char_003_test", "真理", "Истина"),
            ("char_004_test", "玛恩纳", "Młynar"),
            ("char_005_test", "Mon3tr", "Mon3tr"),
            ("char_006_test", "无外文", ""),
        ]
        characters = {
            operator_id: {"name": name, "appellation": appellation}
            for operator_id, name, appellation in source_names
        }
        handbook = {
            "handbookDict": {
                operator_id: {
                    "storyTextAudio": [{"storyTitle": "档案", "stories": [{"storyText": "原文"}]}]
                }
                for operator_id, _, _ in source_names
            }
        }
        summaries, profiles = project_operators(characters, {}, handbook, {})
        expected = [(name, appellation) for _, name, appellation in source_names]
        self.assertEqual([(item["name"], item["appellation"]) for item in summaries], expected)
        self.assertEqual([(item["name"], item["appellation"]) for item in profiles], expected)

    def test_missing_appellation_projects_an_empty_string(self):
        operator_id = "char_001_test"
        characters = {operator_id: {"name": "无外文"}}
        handbook = {
            "handbookDict": {
                operator_id: {
                    "storyTextAudio": [{"storyTitle": "档案", "stories": [{"storyText": "原文"}]}]
                }
            }
        }
        summaries, profiles = project_operators(characters, {}, handbook, {})
        self.assertEqual(summaries[0]["appellation"], "")
        self.assertEqual(profiles[0]["appellation"], "")
