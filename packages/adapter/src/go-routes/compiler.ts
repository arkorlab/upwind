import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export interface GoRouteSource {
  readonly id: string;
  readonly pathname: string;
  readonly sourcePage: string;
}

export interface GoConditionNames {
  readonly conditionHeaders: string[];
  readonly conditionCookies: string[];
}

export interface GoProxySource {
  readonly sourcePage: string;
  readonly basePath: string;
  readonly skipProxyUrlNormalize: boolean;
}

interface BuildResult extends GoConditionNames {
  readonly wasmExecPath: string;
}

export async function compileGoRoutes(options: {
  readonly routes: readonly GoRouteSource[];
  readonly templates: string;
  readonly proxy?: GoProxySource;
  readonly guard?: GoConditionNames;
  readonly projectDir: string;
  readonly outDir: string;
  readonly turbopackRoot?: string;
}): Promise<BuildResult & { wasmPath: string }> {
  const work = await mkdtemp(path.join(tmpdir(), 'upwind-go-routes-'));
  const outDir = path.resolve(options.outDir);
  const wasmPath = path.join(outDir, options.proxy === undefined ? 'routes.wasm' : 'proxy.wasm');
  try {
    await mkdir(outDir, { recursive: true });
    const plan = path.join(work, 'plan.json');
    await writeFile(
      plan,
      JSON.stringify({
        proxy: options.proxy,
        guard: options.guard,
        routes: options.routes.map(({ id, pathname, sourcePage }) => {
          return {
            id,
            pathname,
            sourcePage,
          };
        }),
        projectDir: path.resolve(options.projectDir),
        turbopackRoot: path.resolve(options.projectDir, options.turbopackRoot ?? '.'),
        wasmPath,
        templates: options.templates,
      }),
    );
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      GOWORK: 'off',
      GO111MODULE: 'on',
      GOENV: 'off',
      GOFLAGS: '',
      GOTOOLCHAIN: 'local',
      GOPROXY: 'off',
      // Go can place a direct private-module lookup ahead of the disabled proxy.
      GOPRIVATE: '',
      GONOPROXY: '',
      GOSUMDB: 'off',
      CGO_ENABLED: '0',
    };
    // Run the build helper on the host. It compiles the guest using the same Go installation.
    delete env['GOOS'];
    delete env['GOARCH'];
    const configuredGo = process.env['TURBOPACK_GO'];
    let go = configuredGo === undefined || configuredGo === '' ? 'go' : configuredGo;
    if ((go.includes('/') || go.includes('\\')) && !path.isAbsolute(go)) {
      go = path.resolve(options.projectDir, go);
    }
    const { stdout } = await run(
      go,
      [
        'run',
        path.join(options.templates, 'go-routes/build.go'),
        path.join(options.templates, 'go-routes/proxy.go'),
        plan,
      ],
      {
        cwd: work,
        env,
      },
    );
    const result = JSON.parse(stdout) as BuildResult;
    return { wasmPath, ...result };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
