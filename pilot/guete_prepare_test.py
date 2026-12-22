import unittest
from guete_prepare import prepare


def panel(page, body):
    return f'<div class="fusion-panel"><span class="fusion-toggle-heading">{page}</span><div class="panel-body">{body}</div></div>'


class PreparationTests(unittest.TestCase):
    def test_explicit_references_and_unmapped_continuation(self):
        html = panel(604, '<h1>Sūrah 112</h1><ol start="3"><li>TEST &amp; Text[1]</li><li>TEST 4</li></ol>')
        html += panel(42, '<ol start="255"><li>TEST ohne Sure</li></ol>')
        result = prepare(html, 'test', '2026-12-22T00:00:00Z')
        self.assertEqual([(r['surah'], r['ayah']) for r in result['verses']], [(112, 3), (112, 4)])
        self.assertEqual(result['verses'][0]['de'], 'TEST & Text[1]')
        self.assertTrue(all(r['status'] == 'draft' for r in result['verses']))
        self.assertIsNone(result['unmapped'][0]['surah'])

    def test_duplicate_reference_and_changed_markup_fail(self):
        p = panel(1, '<h1>Sūrah 1</h1><ol><li>TEST</li></ol>')
        with self.assertRaises(ValueError):
            prepare(p + p, 'test', '2026-12-22T00:00:00Z')
        with self.assertRaises(ValueError):
            prepare('<p>Unexpected</p>', 'test', '2026-12-22T00:00:00Z')


if __name__ == '__main__':
    unittest.main()
