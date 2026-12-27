"""Attach bounded conclusions to the evidence index. Do not infer independent defect counts."""
from collections import Counter

EXPECT = {
    'build':'Install, prepare and build with the declared requirements.',
    'startup':'Start a local preview ready to take requests.',
    'gate':'Evaluate the original test body, preserving its expected-failure gate separately.',
    'runtime':'Serve the target request from the application worker.',
    'expected':'Reject the invalid application as checked by the upstream test.',
    'empty':'Exercise an observable application requirement.',
    'constant':'Exercise an observable application requirement.',
    'forced':'Run the original body.',
    'timeout':'Complete the upstream test within its deadline.',
    'browser':'Maintain the browser connection while running the test.',
}
ACTIONS = {
    '03':'Recreate declared versions and validate dependencies against the adapter template.',
    '04':'Keep the diagnostic separately. Test the public contract without relying on internal output.',
    '05':'Record the infrastructure dependency and validate the portable part separately.',
    '07':'Repeat under matching host services before inferring production behavior.',
    '08':'Repeat with isolated browser processes and collect lifecycle traces.',
    '10':'Keep requirements intact. Separate unsupported scope from unexpected defects.',
    '11':'Compare with the plain Next control and track the first differing behavior.',
    '14':'Inspect the linked diagnostic and isolate it before assigning a cause.',
}
FIX = {
    'trace-empty':('Verify the header independently and provide a portable span sink.', 'Source lines 167–178 and 982–987. Reaching getTree proves status 200. Empty trace list does not establish correct middleware headers.'),
    'ON-PORT':('Retry only confirmed pre-ready bind collisions within the original deadline.', 'Post-cohort guard tested separately. See the five targeted runs in results/port.csv.'),
    'ON-RESUME-LIMIT':('Respect the runtime output bound. Do not silently reduce the input limit.', '25mb diagnostic met 7/7 in five sweeps. See reproductions/opennext/POSTPONED.md for the differing limits.'),
    'ON-RSC':('Isolate the ImageResponse cache branch with the resolved cacheComponents flag.', 'Diagnostic define only. Bundling succeeded in the Node-only reduction. This does not establish that 21 blocked bodies would pass. See reproductions/opennext/FOLLOWUP.md.'),
    'ON-PAGES-FALLBACK':('Fix the AWS seed transformation of fallback:true Pages routes upstream.', 'Diagnostic single copied entry only. Five 500s became five 200s. No change to the comparison.'),
    'ON-PATH':('Resolve the declared nested app and output directories at build and preview.', 'Initial 8/12 in 52060014227 (results/nested.csv) and the remaining Nx 4/4 after split build in 52062085872 (results/nx.csv).'),
    'ON-TYPES':('Use explicit .mjs config outside TypeScript inputs.', '7/7 passed in 52055572662.'),
    'ON-ASSETS':('Route static requests through the Worker first.', '9/9 passed in 52055572662.'),
    'reserved-error':('Apply the v16.5.3 gate to every adapter.', 'Fixed scoring in 950af844. See corrected/changes.csv.'),
    'reserved-response':('Check direct routing to /_error without changing internal error handling.', 'Independent control still returned 200 on Upwind 0.9.0.'),
    'vinext-preview-id':('Forward build deployment ID to preview.', 'Passed in 51758237948 and 52054707038.'),
    'vinext-http-prerender':('Test Static Assets for this immutable fixture. Retain KV for writable ISR.', 'Separate storage control in results/sensitivity.csv.'),
    'vinext-render-log':('Observe the request independently of captured preview logs.', 'No replacement in headline counts.'),
    'form-prefetch':('Repeat the original unmodified Form test.', 'See results/form.csv. Causality of historical timeout uncertain.'),
    'cyclic-exif-in-miniflares-images':('Repeat identical requests with cold and warm state.', 'Five Upwind controls recorded separately in targeted.csv.'),
}
def explain(adapter,group,code,members,original):
    targets=sorted({r['suite'] for r in members})
    details=sorted({r['detail'] for r in members})
    phases=sorted({r['phase'] for r in members})
    fix,result=FIX.get(group,(ACTIONS.get(code,'See the relevant specialist notes.'),'No verified remediation for this group.'))
    # A symptom may be well supported even when its origin is unknown.
    confidence='low' if code=='14' else 'medium'
    if group in {'ON-RSC','ON-PAGES-FALLBACK','ON-TYPES','ON-ASSETS','vinext-preview-id','reserved-error','reserved-response',
                 'empty-body','constant','metadata-bundle','vinext-cache-stages'}:
        confidence='high'
    target='cloudflare' if adapter=='upwind' else adapter
    return dict(
        expected=sorted({EXPECT.get(k,'Satisfy the named upstream assertions for the retained IDs.') for k in phases}),
        observed=dict(Counter(r['body'] for r in members)),
        root_cause=None if code=='14' else details,
        source='https://github.com/vercel/next.js/tree/975316f40fa35190800c810527eeeeba42f09310/ + affected_suites',
        reproduce=f'python3 scripts/recount.py DATA results' if original else 'bash scripts/corrected.sh DATA NEXT',
        rerun_inputs=dict(ref=members[0]['commit'],target=target,node='24',nextjsRef='v16.5.3',tests=' '.join(targets) if len(targets)<=10 else 'join affected_suites with spaces, in batches'),
        remediation=fix,after=result,confidence=confidence,
        uncertainty=('Individual cause and independence unresolved.' if code=='14' else
                     'Local observation or scope only. Does not establish production impact or a count of defects.'))
