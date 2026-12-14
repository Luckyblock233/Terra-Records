from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, main
from unittest.mock import patch
import hashlib
import io
import json
import sys
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from bootstrap import bootstrap
from story_data import data_store
from story_data.data_updates import API, DOWNLOAD, REPOSITORY, UpdateError, validate_projection


class BootstrapTests(TestCase):
    def setUp(self):
        temp = TemporaryDirectory(dir=Path(__file__).resolve().parent)
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.generated = self.root / data_store.PROJECTION_DIR
        story = {
            "storyName": "测试剧情",
            "storyList": [
                {"id": 100, "prop": "name", "attributes": {"name": "甲", "content": "你好"}},
                {"id": 102, "prop": "Decision", "attributes": {"options": "继续;等待"}},
            ],
        }
        payload = io.BytesIO()
        with zipfile.ZipFile(payload, "w") as package:
            package.writestr("zh_CN/gamedata/story/test.json", json.dumps(story))
            package.writestr("zh_CN/summaries.json", json.dumps({"TEST": "测试摘要"}))
        self.content = payload.getvalue()
        self.snapshot = hashlib.sha256(self.content).hexdigest()
        self.manifest = {
            "contractVersion": "prts-mcp-data/v1",
            "assets": {"zh_CN.zip": {"sha256": self.snapshot, "size": len(self.content)}},
        }
        tag = "data-26-10-22-14-02-11-test"
        self.release = {
            "tag_name": tag,
            "html_url": f"https://github.com/{REPOSITORY}/releases/tag/{tag}",
            "published_at": "2026-10-25T00:00:00Z",
            "assets": [
                {
                    "name": name,
                    "size": size,
                    "browser_download_url": f"{DOWNLOAD}{tag}/{name}",
                }
                for name, size in (("manifest.json", 100), ("zh_CN.zip", len(self.content)))
            ],
        }
        (self.root / "config").mkdir()
        (self.root / "config/data-source.json").write_text(
            json.dumps(
                {
                    "repository": REPOSITORY,
                    "releaseTag": tag,
                    "asset": "zh_CN.zip",
                    "sha256": self.snapshot,
                }
            ),
            encoding="utf-8",
        )

    def fetch(self, url):
        if url == API + "/releases/tags/" + self.release["tag_name"]:
            return self.release
        self.assertEqual(url, self.release["assets"][0]["browser_download_url"])
        return self.manifest

    def download(self, asset, path, progress):
        self.assertEqual(asset, self.release["assets"][1])
        path.write_bytes(self.content)

    def test_fresh_checkout_needs_no_upstream_repository(self):
        result = bootstrap(self.root, get_json=self.fetch, download=self.download)
        self.assertEqual(result["chapters"], 1)
        self.assertFalse((self.root / "upstream").exists())
        self.assertTrue((self.generated / "figure-usage.json").exists())
        self.assertEqual(
            validate_projection(self.generated, self.snapshot),
            {"chapters": 1, "searchableLines": 2},
        )
        catalog = data_store.read_json(self.generated / "catalog.json")
        self.assertEqual(
            catalog["snapshot"],
            {
                "id": self.snapshot,
                "releaseTag": self.release["tag_name"],
                "releaseUrl": self.release["html_url"],
                "publishedAt": self.release["published_at"],
            },
        )
        chapter_id = catalog["chapters"][0]["id"]
        chapter = data_store.read_json(self.generated / "chapters" / f"{chapter_id}.json")
        self.assertEqual(chapter["summary"], "测试摘要")
        choice = chapter["lines"][1]
        self.assertEqual(
            (choice["index"], choice["sourceId"], choice["pointer"]), (1, 102, "/storyList/1")
        )
        self.assertEqual(choice["raw"], chapter["raw"]["storyList"][1])

        def no_network(*args):
            raise AssertionError("Existing verified package should be reused")

        bootstrap(self.root, get_json=no_network, download=no_network)

    def test_corrupt_download_preserves_existing_package_and_projection(self):
        archive = self.root / "data/raw/zh_CN.zip"
        archive.parent.mkdir(parents=True)
        archive.write_bytes(b"old archive")
        self.generated.mkdir()
        catalog = self.generated / "catalog.json"
        catalog.write_bytes(b"old catalog")
        self.content = b"x" * len(self.content)
        with self.assertRaises(UpdateError):
            bootstrap(self.root, get_json=self.fetch, download=self.download)
        self.assertEqual(archive.read_bytes(), b"old archive")
        self.assertEqual(catalog.read_bytes(), b"old catalog")
        self.assertFalse((archive.parent / "zh_CN.zip.part").exists())

    def test_conflicting_github_digest_rejected_before_download(self):
        self.release["assets"][1]["digest"] = "sha256:" + "e" * 64
        with self.assertRaises(UpdateError):
            bootstrap(self.root, get_json=self.fetch, download=self.fail)

    def test_validation_rejects_out_of_bounds_index(self):
        bootstrap(self.root, get_json=self.fetch, download=self.download)
        path = self.generated / "search.json"
        records = data_store.read_json(path)
        records[0]["index"] = 100
        path.write_text(json.dumps(records), encoding="utf-8")
        with self.assertRaisesRegex(UpdateError, "全文索引"):
            validate_projection(self.generated, self.snapshot)

    def test_legacy_snapshot_and_generated_data_can_be_read_independently(self):
        bootstrap(self.root, get_json=self.fetch, download=self.download)
        old_id = "a" * 64
        previous = self.root / "reader/snapshots" / old_id
        previous.mkdir(parents=True)
        (previous / "catalog.json").write_text("{}", encoding="utf-8")
        pointer = self.root / "data/active-reader.json"
        pointer.write_text(json.dumps({"snapshotId": old_id}), encoding="utf-8")
        with (
            patch.object(data_store, "ROOT", self.root),
            patch.object(data_store, "ACTIVE", pointer),
        ):
            self.assertEqual(data_store.dataset_dir(), previous)
            self.assertEqual(data_store.dataset_dir(self.snapshot), self.generated)
            with self.assertRaises(ValueError):
                data_store.dataset_dir("../invalid")


if __name__ == "__main__":
    main()
