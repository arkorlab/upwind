"""Run with python3 reproductions/assertions/test_locations.py."""
import unittest

from inspect_failures import REFUSAL, diagnostics, kind, locate, restore

SUITE = 'test/e2e/alpha/index.test.ts'
SOURCE = 'expect(res.status).toBe(200)'
FAIL = 'FAIL Turbopack ' + SUITE
HEADER = '    expect(received).toBe(expected) // Object.is equality'
LINES = [
    HEADER, '', '    Expected: 200', '    Received: 500', '',
    '    > 12 |   ' + SOURCE, '         |                      ^',
    '      at Object.toBe (e2e/alpha/index.test.ts:12:22)',
]
ENDING = SUITE + ' failed due to Error: failed with code: 1'
RETRIES = SUITE + ' failed to pass within 0 retries'


def location(lines, source=SOURCE):
    def blob(name):
        if name != SUITE:
            raise ValueError(name)
        return ['']*11+[source]
    return locate(SUITE, lines, list(range(101, 101+len(lines))), blob, kind(lines))


class Locations(unittest.TestCase):
    def test_direct(self):
        self.assertEqual(location(LINES), ('self', '', 12, 22, 108, 106, 1, '200', '500'))

    def test_false_path(self):
        frame = LINES[-1].replace('alpha','beta')
        self.assertFalse(any(location(LINES[:-1]+[frame])))

    def test_mismatched_source(self):
        self.assertFalse(any(location(LINES,'expect(res.status).toBe(404)')[-4:]))

    def test_not_an_http_field(self):
        text = 'expect(size).toBe(200)'
        record = location([s.replace(SOURCE,text) for s in LINES], text)
        self.assertEqual(record[-3:], (1,'',''))

    def test_printed_matcher_after_deploy_error(self):
        record = location(['    Custom deploy script failed: timeout']+LINES)
        self.assertEqual(record[-3:], (0,'',''))

    def test_nested_cause(self):
        self.assertFalse(any(location([HEADER, '    Cause:']+LINES)))

    def test_duplicate_title_and_interruption(self):
        lines = [FAIL, '  ● alpha › ti'+ENDING, RETRIES, 'tle', HEADER, '  ● alpha › title',
                 HEADER, 'Test Suites: 1 failed', '  ● alpha › title']
        self.assertEqual(diagnostics(lines)[SUITE,'alpha title'], [[2,4,5], [6,6,7]])

    def test_one_well_formed_interruption_only(self):
        lines = [HEADER[:20]+ENDING, RETRIES, HEADER[20:], '']
        self.assertEqual(restore(SUITE,lines,0,4),([HEADER,''],[1,4]))
        self.assertEqual(restore(SUITE,lines,0,2),(lines[:2],[1,2]))
        self.assertEqual(restore(SUITE+'x',lines,0,4),(lines,[1,2,3,4]))

    def test_unavailable_log_reader(self):
        lines = ['The spans of trace(s)  were captured, but no later poll confirmed',
                 'Captured so far:', '(none)', 'Polls:', 'poll 1: reading failed: Error: '+REFUSAL]
        self.assertEqual(kind(lines), 'trace-polls-refused')
        self.assertEqual(kind(lines+['poll 2: network timeout']), 'trace-collection')


if __name__ == '__main__':
    unittest.main()
