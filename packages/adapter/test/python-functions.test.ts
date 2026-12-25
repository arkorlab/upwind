import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  dependencyManifestFor,
  dynamicSegment,
  findPythonFunctions,
  pythonPathnames,
  pythonVersionFor,
  satisfies,
} from '../src/python-functions.ts';
import { definesPythonEntry } from '../src/python-source.ts';

describe('definesPythonEntry', () => {
  it.each([
    [
      'a request handler class',
      'from http.server import BaseHTTPRequestHandler\n\nclass handler(BaseHTTPRequestHandler):\n    pass\n',
    ],
    ['a WSGI app', 'from flask import Flask\napp = Flask(__name__)\n'],
    [
      'an annotated ASGI app',
      'from fastapi import FastAPI\napp: FastAPI = FastAPI(\n    title="x",\n)\n',
    ],
    [
      'an application',
      'from django.core.wsgi import get_wsgi_application\napplication = get_wsgi_application()\n',
    ],
    ['a function', 'def app(environ, start_response):\n    pass\n'],
    ['a coroutine', 'async def app(scope, receive, send):\n    pass\n'],
    ['an import', 'from api.server import app\n'],
    ['an import among others', 'from api.server import (\n    other,\n    handler,\n)\n'],
    ['an aliased import', 'from api.server import server as app\n'],
    ['a module imported as one', 'import api.server as application\n'],
    ['a lazy import', 'lazy from api.server import (\n    other,\n    app,\n)\n'],
    ['a module imported lazily as one', 'lazy import api.server as application\n'],
    ['a chained assignment', 'handler = app_instance = make()\n'],
    [
      'one after a docstring and comments',
      '"""A function.\n\napp = no\n"""\n# app = no\nx = 1; app = make()\n',
    ],
    ['one after a line continuation', 'app = \\\n    make()\n'],
    ['a parenthesized target', '(app, settings) = create_app()\n'],
    ['a nested target', '[(config, app), rest] = make()\n'],
    ['an unpacked target', 'settings, *app = make()\n'],
    ['one after an inline suite on its own line', 'def helper(): pass\napp = make()\n'],
    ['a parenthesized name', '(app) = make()\n'],
    ['a starred target in brackets', '[settings, *app] = make()\n'],
    ['a target after a name that starts with a keyword', 'força, app = make()\n'],
    [
      'a statement after an annotated name that starts with a keyword',
      'força: int = 1; app = make()\n',
    ],
    [
      'a statement after an f-string that reuses its quotes',
      'label = f"{data["#"]}"; app = make()\n',
    ],
    ["a statement after a format specification's field", 'label = f"{x:{"#"}}"; app = make()\n'],
    ['a statement after a nested f-string', 'label = f"{f"{name}"!r:>10}"; app = make()\n'],
    ['a lambda as the value', 'app = lambda environ, start_response: []\n'],
    [
      'a definition after a raw f-string with a backslash before a doubled brace',
      'label = rf"{name}\\{{"\ndef app(environ, start_response):\n    pass\n',
    ],
    ['a statement after a backslash before a field', 'label = f"\\{data["#"]}"; app = make()\n'],
    [
      "a statement after a backslash before a format specification's field",
      'label = f"{x:\\{"#"}}"; app = make()\n',
    ],
    [
      "a statement after a format specification's field that starts with a set",
      'label = rf"{7:\\{{">4"}.pop()}}"; app = lambda environ, start_response: []\n',
    ],
    [
      "a statement after a format specification's field that starts with a set, without a backslash",
      'label = f"{7:{{">4"}.pop()}}"; app = make()\n',
    ],
    ['a statement after a string right after a keyword', "label = color or'#000'; app = make()\n"],
    [
      "a definition after a field's string right after a keyword",
      'label = f"{color or\'#000\'}"\napp = make()\n',
    ],
    [
      'a statement after a plain string right after a keyword that ends in a prefix letter',
      'x = 1 if"{"else 2; app = make()\n',
    ],
    ['an annotation that is a lambda', 'app: lambda: int = make()\n'],
    ['an annotation that is a lambda with a default', 'app: lambda x=0: int = make()\n'],
    [
      "a definition after a field's string continued over a Windows line end",
      'label = f"{\'hello\\\r\nworld\'}"\r\napp = make()\r\n',
    ],
    [
      'a statement after a string continued over a Windows line end',
      "label = 'hello\\\r\nworld'; app = make()\r\n",
    ],
    ['one after a line continued over a Windows line end', 'app = \\\r\n    make()\r\n'],
    [
      'a definition after a comment that ends a classic Mac OS line',
      'x = 1  # note\rapp = make()\r',
    ],
    [
      'a statement after a string continued over a classic Mac OS line end',
      "label = 'a\\\rb'; app = make()\r",
    ],
  ])('finds %s', (_name, source) => {
    expect(definesPythonEntry(source)).toBe(true);
  });

  it.each([
    ['a helper module', 'def authorized(headers):\n    return True\n'],
    ['a lazy import of others', 'lazy from api.app import helper\nlazy import app.server\n'],
    ['one only inside a block', "if __name__ == '__main__':\n    app = make()\n"],
    [
      'one only inside a block, with Windows line ends',
      "if __name__ == '__main__':\r\n    app = make()\r\n",
    ],
    ['one only in a string', 'text = """\napp = make()\n"""\n'],
    ['one only in a comment', '# app = make()\nvalue = 1\n'],
    ['a keyword argument', 'run(app=make())\n'],
    ['a comparison', 'ok = value == app\n'],
    ['an attribute', 'module.app = make()\n'],
    ['a longer name', 'my_app = make()\napplication_name = "x"\nclass Handler:\n    pass\n'],
    ['an annotation without a value', 'app: object\n'],
    ['one inside a function', 'def make():\n    app = 1\n    return app\n'],
    ['one in an inline suite, after a semicolon', 'def helper(): pass; app = object()\n'],
    ['one in an inline if, after a semicolon', 'if ready: x = 1; app = make()\n'],
    ['a keyword argument in a subscript', 'routes[run(app=make())] = 1\n'],
    ['a default value', 'def make(app=None): pass\n'],
    ['an inline suite that assigns', 'def configure(config, app, debug): app.debug = debug\n'],
    ['an inline if that assigns', 'if ready: app = make()\n'],
    ['a lambda in a subscript', 'callbacks = {}\ncallbacks[lambda app: (0, app)] = True\n'],
    ['a tuple key in a subscript', 'cache[tuple((region, app, env) for app in apps)] = result\n'],
    ['a subscript of a parenthesized name', '(app)[0] = 1\n'],
    ['an attribute in a target list', 'module.app, other = make()\n'],
    [
      'a definition whose name starts with an entry name',
      'def appé(): pass\nclass handlerß: pass\n',
    ],
    ["a lambda's defaults", 'callback = lambda x=0, app=1: None\n'],
    ["a lambda's parameter", 'handler_of = lambda request, app=None: app\n'],
    ['an annotation that is a lambda with a default, without a value', 'app: lambda x=0: int\n'],
    [
      'a comment after an f-string that reuses its quotes',
      'label = f"{data["#"]}"  # app = make()\n',
    ],
  ])('finds no entry in %s', (_name, source) => {
    expect(definesPythonEntry(source)).toBe(false);
  });
});

describe('pythonPathnames', () => {
  it('answers a file by its path, and an index by its directory too', () => {
    expect(pythonPathnames('api/compute.py')).toStrictEqual(['/api/compute']);
    expect(pythonPathnames('api/v1/users.py')).toStrictEqual(['/api/v1/users']);
    expect(pythonPathnames('api/index.py')).toStrictEqual(['/api', '/api/index']);
    expect(pythonPathnames('api/v1/index.py')).toStrictEqual(['/api/v1', '/api/v1/index']);
  });

  it('names the dynamic segment of a file', () => {
    expect(dynamicSegment('api/users/[id].py')).toBe('[id].py');
    expect(dynamicSegment('api/[...slug]/index.py')).toBe('[...slug]');
    expect(dynamicSegment('api/users.py')).toBeUndefined();
  });
});

describe('satisfies', () => {
  it.each([
    ['3.12', '>=3.10', true],
    ['3.12', '>=3.10,<3.12', false],
    ['3.12', '==3.12.*', true],
    ['3.13', '~=3.12', false],
    ['3.12', '~=3.12.4', true],
    ['3.12', '>3.12.1', false],
    ['3.13', '!=3.12', true],
    ['3.12', '<=3.12', true],
    // A major version alone: `<4` is `<4.0`, and `==3.*` any 3.x, as PEP 440 reads them.
    ['3.13', '>=3.13,<4', true],
    ['3.14', '<4', true],
    ['3.12', '==3.*', true],
    ['3.12', '!=3.*', false],
    ['3.12', '>=4', false],
  ] as const)('reads %s against %s as Vercel does', (version, specifiers, expected) => {
    expect(satisfies(version, specifiers)).toBe(expected);
  });

  it('cannot read what is not a specifier', () => {
    expect(satisfies('3.12', 'latest')).toBeUndefined();
    expect(satisfies('3.12', '')).toBeUndefined();
  });
});

describe('a project', () => {
  let project: string;

  async function write(files: Record<string, string>): Promise<void> {
    for (const [file, content] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(project, file)), { recursive: true });
      await writeFile(path.join(project, file), content);
    }
  }

  beforeEach(async () => {
    project = await mkdtemp(path.join(tmpdir(), 'upwind-python-functions-'));
  });

  afterEach(async () => {
    await rm(project, { recursive: true, force: true });
  });

  it('finds the functions Vercel finds, and not the modules they import', async () => {
    await write({
      'api/_http.py': 'def respond(handler):\n    pass\n',
      'api/_logic.py': 'app = "not a function: its name starts with _"\n',
      'api/_model/tokenizer.json': '{}',
      'api/compute.py':
        'from http.server import BaseHTTPRequestHandler\nfrom api._http import respond\n\nclass handler(BaseHTTPRequestHandler):\n    pass\n',
      'api/embed.py': 'class handler:\n    pass\n',
      'api/helpers.py': 'def helper():\n    pass\n',
      'api/v1/index.py': 'app = object()\n',
      'api/.hidden/x.py': 'app = object()\n',
      'api/node_modules/x.py': 'app = object()\n',
      'api/cron/route.ts': 'export {}',
      'scripts/tool.py': 'app = object()\n',
    });

    await expect(findPythonFunctions(project)).resolves.toStrictEqual([
      { file: 'api/compute.py', pathnames: ['/api/compute'] },
      { file: 'api/embed.py', pathnames: ['/api/embed'] },
      { file: 'api/v1/index.py', pathnames: ['/api/v1', '/api/v1/index'] },
    ]);
  });

  it('finds none without an api directory', async () => {
    await expect(findPythonFunctions(project)).resolves.toStrictEqual([]);
  });

  it('takes the nearest .python-version over requires-python', async () => {
    await write({
      '.python-version': '3.13\n',
      'pyproject.toml': '[project]\nname = "x"\nrequires-python = ">=3.14"\n',
      'api/x.py': 'app = 1\n',
    });

    await expect(pythonVersionFor(project, 'api/x.py')).resolves.toStrictEqual({
      version: '3.13',
      source: '.python-version',
    });

    await write({ 'api/.python-version': '# pinned\n3.14.1\n' });

    await expect(pythonVersionFor(project, 'api/x.py')).resolves.toStrictEqual({
      version: '3.14',
      source: 'api/.python-version',
    });
  });

  it('takes the first version requires-python allows, the default first', async () => {
    await write({
      'pyproject.toml': '[project]\nname = "x"\nrequires-python = ">=3.10"\n',
      'api/x.py': 'app = 1\n',
    });

    await expect(pythonVersionFor(project, 'api/x.py')).resolves.toStrictEqual({
      version: '3.12',
      source: '"requires-python" in pyproject.toml',
    });

    await write({ 'pyproject.toml': '[project]\nname = "x"\nrequires-python = ">=3.13"\n' });

    await expect(pythonVersionFor(project, 'api/x.py')).resolves.toMatchObject({ version: '3.14' });
  });

  it.each([
    { '.python-version': '3.15\n' },
    { '.python-version': '3.15.3\n' },
    { 'pyproject.toml': '[project]\nname = "x"\nrequires-python = ">=3.15"\n' },
    { 'Pipfile.lock': JSON.stringify({ _meta: { requires: { python_version: '3.15' } } }) },
  ])('takes 3.15 where the project asks for it: %j', async (files) => {
    await write({ ...files, 'api/x.py': 'app = 1\n' });

    const chosen = await pythonVersionFor(project, 'api/x.py');

    expect(chosen.version).toBe('3.15');
    expect(chosen.warning).toBeUndefined();
  });

  it('reads a major version alone as any of its minor versions', async () => {
    await write({ '.python-version': '3\n', 'api/x.py': 'app = 1\n' });

    await expect(pythonVersionFor(project, 'api/x.py')).resolves.toStrictEqual({
      version: '3.12',
      source: '.python-version',
    });

    await rm(path.join(project, '.python-version'));
    await write({
      'pyproject.toml': '[project]\nname = "x"\nrequires-python = ">=3.13,<4"\n',
    });

    // As for `>=3.13`: the first available version it allows, the default first.
    await expect(pythonVersionFor(project, 'api/x.py')).resolves.toStrictEqual({
      version: '3.14',
      source: '"requires-python" in pyproject.toml',
    });
  });

  it('looks for requires-python apart from the manifest the dependencies come from', async () => {
    await write({
      'pyproject.toml': '[project]\nname = "x"\nrequires-python = ">=3.13"\n',
      'api/requirements.txt': 'numpy\n',
      'api/x.py': 'app = 1\n',
    });

    await expect(dependencyManifestFor(project, 'api/x.py')).resolves.toBe('api/requirements.txt');
    await expect(pythonVersionFor(project, 'api/x.py')).resolves.toStrictEqual({
      version: '3.14',
      source: '"requires-python" in pyproject.toml',
    });

    // A pyproject.toml without one is passed over for the next one up.
    await write({ 'api/pyproject.toml': '[project]\nname = "api"\n' });

    await expect(pythonVersionFor(project, 'api/x.py')).resolves.toMatchObject({
      version: '3.14',
    });
  });

  it('warns, and takes the default, for a version not available', async () => {
    await write({ '.python-version': '3.9\n', 'api/x.py': 'app = 1\n' });

    const chosen = await pythonVersionFor(project, 'api/x.py');

    expect(chosen.version).toBe('3.12');
    expect(chosen.warning).toContain('is not available');
  });

  it("moves a Pipfile.lock's older version up to the default", async () => {
    await write({
      'Pipfile.lock': JSON.stringify({ _meta: { requires: { python_version: '3.9' } } }),
      'api/x.py': 'app = 1\n',
    });

    await expect(pythonVersionFor(project, 'api/x.py')).resolves.toStrictEqual({
      version: '3.12',
      source: 'Pipfile.lock',
    });
  });

  it('takes the default without anything asking for a version', async () => {
    await write({ 'requirements.txt': 'numpy\n', 'api/x.py': 'app = 1\n' });

    await expect(pythonVersionFor(project, 'api/x.py')).resolves.toStrictEqual({ version: '3.12' });
  });

  it('takes the nearest manifest, by the order one is taken over another', async () => {
    await write({
      'requirements.txt': 'numpy\n',
      Pipfile: '[packages]\n',
      'api/x.py': 'app = 1\n',
    });

    await expect(dependencyManifestFor(project, 'api/x.py')).resolves.toBe('Pipfile');

    await write({ 'api/requirements.txt': 'pandas\n' });

    await expect(dependencyManifestFor(project, 'api/x.py')).resolves.toBe('api/requirements.txt');
  });

  it('finds no manifest where there is none', async () => {
    await write({ 'api/x.py': 'app = 1\n' });

    await expect(dependencyManifestFor(project, 'api/x.py')).resolves.toBeUndefined();
  });
});
