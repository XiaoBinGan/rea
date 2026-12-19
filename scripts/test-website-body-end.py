"""Check that an early body or document end closes the authored head scope."""

import importlib.util
from pathlib import Path
import tempfile
import unittest


ROOT = Path(__file__).resolve().parent.parent


def load_script(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


WEBSITE = load_script("website")
PREPARE = load_script("prepare-website")


class EarlyDocumentEndChecks(unittest.TestCase):
    def test_early_body_or_html_end_stops_head_metadata_scope(self):
        for closing in ("</body>", "</html>"):
            with self.subTest(closing=closing), tempfile.TemporaryDirectory() as directory:
                source = (
                    '<!doctype html><html lang="en"><head><title>Guide</title>'
                    f'{closing}<meta name="robots" content="noindex">'
                    '<meta name="description" content="Body">'
                    '<body><main><h1>Guide</h1></main></body></html>'
                )
                metadata = WEBSITE.PageMetadata()
                metadata.feed(source)
                self.assertEqual(metadata.descriptions, [])
                self.assertFalse(metadata.noindex)
                self.assertEqual(metadata.head_end_offset(source), source.index(closing))

                site = Path(directory)
                page = site / "guides/demo/index.html"
                page.parent.mkdir(parents=True)
                page.write_text(source, encoding="utf-8")
                self.assertEqual(
                    [path.relative_to(site).as_posix() for path, _, _ in WEBSITE.indexable_pages(site)],
                    ["guides/demo/index.html"],
                )
                PREPARE.prepare_sitemap(site)
                self.assertIn(
                    "<loc>https://rea.tools/guides/demo/</loc>",
                    (site / "sitemap.xml").read_text(encoding="utf-8"),
                )


if __name__ == "__main__":
    unittest.main()
