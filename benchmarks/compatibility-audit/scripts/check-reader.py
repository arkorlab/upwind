"""Exercise failure paths of the independent parser with disposable fixtures."""
import contextlib
import io
import json
import shutil
import sys
import tempfile
from pathlib import Path
from zipfile import ZipFile

from recount import messages, recount, require, sha

run=51758237948
source=Path(sys.argv[1])/str(run)

with tempfile.TemporaryDirectory() as tmp:
    dest=Path(tmp)/str(run)
    dest.mkdir()
    for f in ['run.json','jobs','files','1.zip']:
        shutil.copyfile(source/f,dest/f)
    shutil.copytree(source/'logs',dest/'logs')
    def check(reject=None):
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                recount(dest.parent,'vinext',run,True)
        except ValueError as exc:
            require(reject and reject in str(exc),f'{reject} unexpected failure {exc!s}')
        else:
            require(reject is None,'accepted invalid run '+str(reject))
    check()
    files=(dest/'files').read_text()
    (dest/'files').write_text(files+files)
    check('duplicate shard')
    (dest/'files').write_text(files)
    zip_path=dest/'1.zip'
    with zip_path.open('ab') as out:
        out.write(b'tamper')
    check('1.zip')
    with ZipFile(source/'1.zip') as z:
        entries={k:z.read(k) for k in z.namelist()}
    digest=sha((source/'1.zip').read_bytes())
    def simulate(modified,error):
        with ZipFile(zip_path,'w') as z:
            for key,value in modified.items():
                z.writestr(key,value)
        (dest/'files').write_text(files.replace(digest,sha(zip_path.read_bytes())))
        check(error)
    key=next(k for k in entries if k.startswith('results/') and k.endswith('.json'))
    simulate({k:v for k,v in entries.items() if k!=key}, 'inventory')
    meta=json.loads(entries['metadata.json'])
    meta['next']['commit']='different'
    simulate({**entries,'metadata.json':json.dumps(meta)},'identity')
    result=json.loads(entries[key])
    result['interrupted']=True
    simulate({**entries,key:json.dumps(result)},result['path'])
    verdict=json.loads(entries['verdict.json'])
    verdict['cases']['passed']+=1
    simulate({**entries,'verdict.json':json.dumps(verdict)},'tally')
    sample=dest/'log'
    sample.write_text('FAIL test/foo.test.ts\n  ● a › b \n    Error\n'
        '  ● a › ctest/foo.test.ts failed due to Error: failed with code: 1\n'
        'test/foo.test.ts failed to pass within 0 retries\nd\n    Error\n')
    require(set(messages(sample))=={('test/foo.test.ts','a b '),('test/foo.test.ts','a cd')},'interleaving')
    sample.write_text('FAIL test/foo.test.ts\n  ● a › b\n'
        '    Custest/foo.test.ts failed due to Error: failed with code: 1\n'
        'test/foo.test.ts failed to pass within 0 retries\ntom deploy script failed: Node\n')
    require(messages(sample)['test/foo.test.ts','a b']==[(2,'Custom deploy script failed: Node')],'failure interruption')
    print('clean archive accepted, six corruptions rejected, title parsing passed')
