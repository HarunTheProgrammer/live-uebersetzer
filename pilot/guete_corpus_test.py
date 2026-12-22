import unittest
from guete_corpus import extract, canonical_pages
from guete_prepare_test import panel


class CorpusTests(unittest.TestCase):
    def test_continuation_page_uses_canonical_range_and_keeps_notes(self):
        html = panel(42, '<ol start="255"><li>TEST A[1]</li><li>TEST B</li></ol><p>[1] Note</p>')
        result = extract(html, '', 'test', '2026-12-22', page_map={42: [(2, 255), (2, 256)]})
        self.assertEqual([(v['surah'], v['ayah']) for v in result['verses']], [(2, 255), (2, 256)])
        self.assertEqual(result['verses'][0]['de'], 'TEST A[1]')
        self.assertEqual(result['verses'][0]['sourceNotes'], '[1] Note')

    def test_shifted_numbering_quarantines_whole_page(self):
        good = panel(1, '<h1>Sūrah 1</h1><ol><li>TEST</li></ol>')
        bad = panel(2, '<h1>Sūrah 2</h1><ol start="2"><li>Wrong position</li></ol>')
        result = extract(good + bad, '', 'test', '2026-12-22', page_map={1: [(1, 1)], 2: [(2, 1)]})
        self.assertEqual(len(result['verses']), 1)
        self.assertEqual(result['importReport']['rejectedPages'][0]['page'], 2)

    def test_wrong_surah_and_missing_item_fail_closed(self):
        for html in [panel(1, '<h1>Sūrah 2</h1><ol><li>TEST</li></ol>'), panel(1, '<ol><li>TEST</li></ol>')]:
            with self.assertRaises(ValueError):
                extract(html, '', 'test', '2026-12-22', page_map={1: [(1, 1), (1, 2)]})
        with self.assertRaises(ValueError):
            canonical_pages('<quran><suras/><pages/></quran>')


if __name__ == '__main__':
    unittest.main()
