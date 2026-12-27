"""Infer failure locations, not causes, from Jest diagnostics and the pinned source."""
from collections import Counter, defaultdict
from functools import lru_cache
import csv
import json
from pathlib import Path
import re
import subprocess
import sys

NEXT = '975316f40fa35190800c810527eeeeba42f09310'
TARGET = {'upwind': 'cloudflare', 'vinext': 'vinext', 'opennext': 'opennext'}
CONTROL = re.compile(r'^\S+Z |\x1b\[[0-9;]*m')
FAILED = re.compile(r'^FAIL .*?(test/.*?\.test\.[jt]sx?)(?: |$)')
FRAME = re.compile(r'^      at (?:[^(\n]+ \()?((?:lib|e2e|production)/[^:()]+):(\d+):(\d+)\)?$')
HELPERS = {
    'lib/next-modes/next-deploy.ts', 'lib/otel-span-capture.ts',
    'lib/browsers/playwright.ts', 'lib/e2e-utils/index.ts',
    'lib/next-test-utils.ts', 'lib/next-modes/base.ts', 'lib/gate/runtime.ts',
}
REFUSAL = ('Runtime logs are only available for deployments made or inspected '
           'with the Vercel CLI (not with NEXT_TEST_DEPLOY_SCRIPT_PATH).')
MATCHER = re.compile(
    r'expect\(received\)(?:\.(?:rejects|resolves|not))*\.'
    r'(to(?:Be|Equal|Contain|HaveLength|BeDefined|BeUndefined|BeNull|BeOneOf|BeTrue|BeTruthy|BeFalsy|'
    r'BeCloseTo|BeGreaterThan|BeGreaterThanOrEqual|BeLessThan|BeLessThanOrEqual|Match|MatchInlineSnapshot|'
    r'MatchSnapshot|MatchObject|Throw|Include|ContainEqual|StrictEqual))\((?:expected(?:, precision)?|snapshot)?\)(?: // .*)?'
)
HEADERS = {
    'Custom deploy script failed:': 'deploy-script',
    'Failing test passed even though': 'inverted-test-completed',
    'Received a response containing an unexpected substring': 'unexpected-response-content',
    'The same expected substring was sent multiple times': 'repeated-response-content',
    'Expected a response containing the given string': 'missing-response-content',
    'Expected sequence of responses does not match': 'response-order',
    'Expected no network requests': 'unexpected-request',
    'Received a response with an error status': 'response-error',
    'Invalid MCP response': 'mcp-response',
    'Timed out waiting for a request': 'no-request-timeout',
    'thrown: "Exceeded timeout': 'test-timeout',
    'TimeoutError:': 'timeout',
    'TIMED OUT:': 'timeout',
    'SyntaxError:': 'syntax-error',
    'TypeError:': 'type-error',
    'next instance is not initialized': 'next-instance-uninitialized',
    'Value pattern not found in prerender': 'prerender-value',
    'Found no cached value in the HTML': 'cached-value',
    'The spans of trace(s)': 'trace-collection',
}


def kind(block):
    """Match only the first nonblank line. Never search arbitrary emitted build or page text."""
    head = next((x.strip() for x in block if x.strip()), '')
    matcher = MATCHER.fullmatch(head)
    if matcher:
        return 'jest-' + matcher[1]
    if head == REFUSAL:
        return 'runtime-logs-refused'
    if head.startswith('The spans of trace(s)'):
        lines = [s.strip() for s in block]
        if 'Polls:' in lines:
            polls = lines.index('Polls:')
            entries = []
            for line in lines[polls+1:]:
                if not line:
                    break
                entries.append(line)
            if (lines[polls-2:polls] == ['Captured so far:', '(none)'] and entries
                    and all(s == f'poll {i}: reading failed: Error: {REFUSAL}'
                            for i, s in enumerate(entries, 1))):
                return 'trace-polls-refused'
    if head.startswith(('page.', 'locator.', 'browserContext.', 'browserType.')):
        return 'browser-timeout' if 'Timeout' in head else 'browser'
    return next((v for k, v in HEADERS.items() if head.startswith(k)), 'other')


def diagnostics(lines):
    """Find title boundaries from the job, independently of the CSV line references."""
    suite = None
    active = None
    found = defaultdict(list)
    for i, line in enumerate(lines):
        match = FAILED.match(line)
        if match or line.startswith(('PASS ', 'Test Suites:', '  ● ')):
            if active is not None:
                active[2] = i
                active = None
            if match:
                suite = match[1]
            elif line.startswith(('PASS ', 'Test Suites:')):
                suite = None
        if suite and line.startswith('  ● '):
            title = line[4:]
            j = i+1
            suffix = f'{suite} failed due to Error: failed with code: 1'
            if title.endswith(suffix) and lines[j:j+1] == [f'{suite} failed to pass within 0 retries'] and j+1 < len(lines):
                title = title.removesuffix(suffix) + lines[j+1]
                j += 2
            active = [i+1, j, len(lines)]
            found[suite, title.replace(' › ', ' ')].append(active)
    return found


def restore(suite, lines, start, end):
    """Repair one precisely delimited parent-runner insertion. Preserve physical line references."""
    suffix = f'{suite} failed due to Error: failed with code: 1'
    second = f'{suite} failed to pass within 0 retries'
    restored, numbers = [], []
    i = start
    while i < end:
        s = lines[i]
        numbers.append(i+1)
        if s.endswith(suffix) and i+2 < end and lines[i+1] == second:
            s = s.removesuffix(suffix) + lines[i+2]
            i += 2
        restored.append(s)
        i += 1
    return restored, numbers


def source_reader(checkout):
    """Retrieve only committed Next sources, even when the working tree has local edits."""
    git = ['git', '-C', checkout]
    if subprocess.check_output([*git, 'rev-parse', 'HEAD'], text=True).strip() != NEXT:
        raise ValueError('Expected the Next.js 16.5.3 source checkout')

    @lru_cache(maxsize=768)
    def source(path):
        if not path.startswith('test/') or '..' in path.split('/'):
            raise ValueError('Invalid test path')
        return subprocess.check_output([*git, 'cat-file', 'blob', NEXT + ':' + path], text=True).splitlines()
    return source


def status(kind, text, lines):
    """Only report a direct literal numeric check of a response-like object's status."""
    code = re.search(r'\bexpect\((?:res|response|r|resp)\.status(?:Code)?\)\.toBe\(([1-5]\d\d)\)', text)
    if code and kind == 'jest-toBe':
        matches = re.search(r'^    Expected: ([1-5]\d\d)\n    Received: ([1-5]\d\d)$', '\n'.join(lines[:9]), re.M)
        if matches and matches[1] == code[1]:
            return matches[1], matches[2]
    return '', ''


def locate(suite, lines, numbers, source, category):
    # The exact test path is checked, including its directory. Accept a direct local wrapper
    # only for a literal require('./...test') on its own source line.
    own = suite.removeprefix('test/')
    allowed = {own: 'self'}
    for line in source(suite):
        inc = re.fullmatch(r"""require\(['"]\./([a-zA-Z0-9_-]+\.test)['"]\);?""", line)
        if (own.startswith('e2e/trailing-slashes/') and line == "} from './shared-tests.util'"):
            allowed['e2e/trailing-slashes/shared-tests.util.ts'] = 'import'
        if inc:
            relative = Path(own).parent / (inc[1] + Path(own).suffix)
            allowed[relative.as_posix()] = 'import'
    snippets = []
    candidates = []
    for j, line in enumerate(lines):
        # A failed custom deployment can append an Invalid URL cause from a second
        # attempt at reading the failed command's stdout. That is a different stack.
        if line == '    Cause:':
            break
        code = re.fullmatch(r'    >\s*(\d+) \| (.+)', line)
        if code and j+1 < len(lines) and re.fullmatch(r' +\| +\^+', lines[j+1]):
            snippets.append((int(code[1]), code[2].strip(), numbers[j]))
        m = FRAME.fullmatch(line)
        if not m or m[1] not in allowed and m[1] not in HELPERS:
            continue
        path, n, col = m[1], int(m[2]), int(m[3])
        blob = source('test/' + path)
        if not 1 <= n <= len(blob) or col < 1:
            continue
        statement = blob[n-1].strip()
        echo = next((i for number, text, i in snippets if n == number and statement == text), '')
        role = allowed.get(path, 'helper')
        # Prefer a matching echo. Among equivalent frames prefer the test over a helper.
        point = (role, path, n, col, numbers[j], echo, statement)
        candidates.append(((not bool(echo), role == 'helper', j), point))
    if not candidates:
        return ('',)*9
    role, path, n, col, log, echo, text = min(candidates)[1]
    asserted = bool(echo and category.startswith('jest-') and
                    re.search(r'\bexpect\s*\(|\.' + re.escape(category[5:]) + r'\s*\(', text))
    expected, observed = status(category, text, lines) if asserted and role != 'helper' else ('', '')
    return role, path if role != 'self' else '', n, col, log, echo, int(asserted), expected, observed


def inspect(evidence, checkout, matrix):
    source = source_reader(checkout)
    by_job = defaultdict(list)
    counts = Counter()
    seen = set()
    for r in matrix:
        key = r['adapter'], r['id']
        if key in seen or not re.fullmatch(r'[0-9a-f]{24}', r['id']):
            raise ValueError('Duplicate or malformed case ID')
        seen.add(key)
        counts[r['job'], r['suite'], r['full_name']] += 1
        if r['raw'] == 'failed':
            by_job[r['run'], r['job']].append(r)
    output = []
    for (run, job), cases in by_job.items():
        adapter = cases[0]['adapter']
        base = evidence / str(int(run))
        meta, = [x for x in map(json.loads, (base/'jobs').read_text().splitlines()) if x['id'] == int(job)]
        if not meta['name'].startswith(TARGET[adapter] + ' ' + cases[0]['shard'] + '/'):
            raise ValueError('Unexpected job')
        log, = (base/'logs').glob('*_' + meta['name'].replace('/', '_') + '.txt')
        lines = [CONTROL.sub('', s) for s in log.read_text().splitlines()]
        found = diagnostics(lines)
        for r in cases:
            key = (r['suite'], json.loads('"' + r['full_name'] + '"'))
            blocks = found[key]
            loc = '|'.join(str(b[0]) for b in blocks)
            if loc != r['log_line']:
                raise ValueError(f'Diagnostic heading mismatch for {job} {r["id"]}')
            linked = counts[job, r['suite'], r['full_name']] == 1
            state = 'missing' if not blocks else 'duplicate-title' if not linked else 'multiple' if len(blocks)>1 else 'single'
            item = {k:r[k] for k in ('adapter','id','run','job','log_line')}
            item['mapping'] = state
            item['restored_title'] = int(any(a>n for n,a,b in blocks))
            item['restored_first_body'] = ''
            item['first_kind'] = ''
            item['additional_kinds'] = ''
            here = ('',)*9
            if linked and blocks:
                bodies = [restore(r['suite'], lines, a, b) for _, a, b in blocks]
                kinds = [kind(lines) for lines, numbers in bodies]
                item['first_kind'] = kinds[0]
                item['additional_kinds'] = '|'.join(kinds[1:])
                _, a, b = blocks[0]
                text, numbers = bodies[0]
                item['restored_first_body'] = int(b-a != len(text))
                here = locate(r['suite'], text, numbers, source, kinds[0])
            item.update(zip(('source_role','other_path','source_line','source_column','frame_log_line',
                             'echo_log_line','matcher_statement','expected_status','received_status'),here,strict=True))
            output.append(item)
    return sorted(output, key=lambda r:(r['adapter'], r['id']))


def main():
    if len(sys.argv) != 5:
        raise SystemExit('Usage: python3 inspect_failures.py EVIDENCE NEXT CASE_MATRIX OUT_CSV')
    evidence, checkout, matrix, target = map(Path, sys.argv[1:])
    with matrix.open(newline='') as f:
        rows = list(csv.DictReader(f))
    result = inspect(evidence, checkout, rows)
    with target.open('w',newline='') as f:
        writer = csv.DictWriter(f,fieldnames=list(result[0]),lineterminator='\n')
        writer.writeheader()
        writer.writerows(result)
    for adapter in TARGET:
        rr = [r for r in result if r['adapter'] == adapter]
        print(adapter, len(rr), Counter(r['mapping'] for r in rr))
        print('frames', Counter(r['source_role'] for r in rr), 'echoes', sum(bool(r['echo_log_line']) for r in rr))
        print('jest', sum(r['first_kind'].startswith('jest-') for r in rr),
              'statement',sum(r['matcher_statement']==1 for r in rr),
              'status',sum(bool(r['expected_status']) for r in rr))
        print(Counter(r['first_kind'] for r in rr).most_common(8))
        unknown = {r['id'] for r in rows if r['adapter']==adapter and r.get('code')=='14'}
        unresolved = [r for r in rr if r['id'] in unknown]
        print('raw failures also coded 14',len(unresolved),'matcher statement',
              sum(r['matcher_statement']==1 for r in unresolved),
              'status',sum(bool(r['expected_status']) for r in unresolved))


if __name__ == '__main__':
    main()
