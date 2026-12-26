import { createHash } from 'node:crypto';

import {
  type DeploymentBundle,
  DURABLE_OBJECT_EXPORT,
  type WorkerFunctionSpec,
} from '@stayingupwind/core/bundle';
import { DeployRefusalError } from '@stayingupwind/deploy/deploy';

import { type Activation, servesNew } from './activate.ts';
import { type ApplicationBindings, applicationBindings } from './application-bindings.ts';
import { type WorkerBinding, workerForm } from './cloudflare/form.ts';
import {
  type AccountScope,
  createDeployment,
  getVersion,
  listDeployments,
  listVersions,
  putScript,
  type WorkerDeployment,
  type WorkerVersion,
} from './cloudflare/workers.ts';
import { moduleParts } from './functions.ts';
import { objectOwnerName } from './names.ts';
import type { ObjectOwner } from './stores.ts';
import { holdReach, UNREACHED } from './uploads.ts';

/**
 * The application's own Durable Object classes, as a deploy and a rollback change the code they run.
 *
 * Each class is kept in a Worker of its own, its owner, named by the class's binding and by no
 * deployment (`objectOwnerName`): a namespace is one Worker's, and outlives every deployment. The
 * Functions of each deployment bind the same namespace, and find the same objects in it.
 *
 * So a class runs one code for every deployment, which makes it the one part of a deployment that
 * cannot be tried beside the live one. A class is given a build's code just before that build's
 * Functions are uploaded, so that they are checked against the class they were built with — and
 * while they are, the class answers the live deployment with that code as well. Where the edge then
 * keeps the deployment it had, its checks failed or the run did, the class is given back the version
 * it ran (`ObjectChange.putBack`). A rollback does the same the other way: the class goes back to
 * the version the deployment gone back to was deployed with.
 *
 * Neither puts back data: what newer code wrote stays written, as a rollback leaves a database. And
 * neither is at once: Cloudflare lets an object that is running keep the code it has for up to five
 * minutes, so the code of one deployment has to be able to talk to the class of the one beside it
 * whatever a run does.
 *
 * https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/
 */

const TAG_PREFIX = 'upwind:do:';
const TAG_DIGITS = 16;
const FULL = 100;

function say(text: string): void {
  console.log(`upwind: ${text}`);
}

function digestOf(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, TAG_DIGITS);
}

/**
 * How the tag of an owner's version begins where it runs this code: the class's modules and what
 * they run on, digested. A rollback finds the version by it from the deployment's kept bundle, which
 * says nothing of what the version was bound to.
 */
function codeTag(spec: WorkerFunctionSpec): string {
  const modules = spec.modules.map((module) => [module.name, module.type, module.blob.sha256]);
  const code = [spec.mainModule, spec.compatibilityDate, spec.compatibilityFlags, modules];
  return `${TAG_PREFIX}${digestOf(code)}:`;
}

/** The whole tag: the code, and everything else the upload says besides a secret's value. */
function tagOf(
  spec: WorkerFunctionSpec,
  bindings: readonly WorkerBinding[],
  logs: boolean,
): string {
  const said = bindings.map((binding) =>
    binding.type === 'secret_text' ? { type: binding.type, name: binding.name } : binding,
  );
  return `${codeTag(spec)}${digestOf([said, logs])}`;
}

/** What an owner runs now. */
interface Running {
  readonly deployment: WorkerDeployment;
  /** The tag of the version that has all of its traffic; nothing where none has, or none is tagged. */
  readonly tag: string | undefined;
}

/** What an owner runs now; nothing for one no code was uploaded to yet. */
async function runningIn(scope: AccountScope, worker: string): Promise<Running | undefined> {
  const [deployment] = (await listDeployments(scope, worker)) ?? [];
  if (deployment === undefined) {
    return undefined;
  }
  const whole = deployment.versions.find((share) => share.percentage === FULL);
  const version =
    whole === undefined ? undefined : await getVersion(scope, worker, whole.version_id);
  return { deployment, tag: version?.annotations?.['workers/tag'] };
}

/** What a run changed of the classes, and how it is undone. */
export interface ObjectChange {
  /** The bindings of the classes given other code, for a run's report. */
  readonly changed: readonly string[];
  /** Give each class back the versions it ran before; said where one could not be. */
  readonly putBack: () => Promise<void>;
}

/** An owner a run gives other code, and what it ran before. */
interface Changed {
  readonly owner: ObjectOwner;
  readonly before: WorkerDeployment;
}

async function putBackAll(
  scope: AccountScope,
  changed: readonly Changed[],
  message: string,
): Promise<void> {
  for (const { owner, before } of changed) {
    try {
      await createDeployment(scope, owner.worker, before.versions, `${message}, put back`);
      say(`put ${owner.binding} back to the code it ran before`);
    } catch (error) {
      // Whether it does is not known where the outcome of a write is not, after which the project
      // lock lets no other be made (`project-lock.ts`), this one among them.
      const versions = before.versions.map((share) => share.version_id).join(', ');
      console.warn(
        `upwind: warning: ${owner.binding} may still run the code this run gave it, which the live deployment was not deployed with: ${error instanceof Error ? error.message : String(error)}; deploy again, or give version ${versions} of ${owner.worker} its traffic back by hand`,
      );
    }
  }
}

export interface ObjectsInput extends ApplicationBindings {
  readonly scope: AccountScope;
  readonly bundleDir: string;
  readonly bundle: DeploymentBundle;
  /** Whether each class's logs are kept, as each Function's are. */
  readonly logs: boolean;
  /** What the versions this run makes are noted as. */
  readonly message: string;
}

function specOf(bundle: DeploymentBundle, binding: string): WorkerFunctionSpec {
  const spec = bundle.functions.durableObjects?.[binding];
  if (spec === undefined) {
    throw new Error(`the build has no Durable Object class called ${binding}`);
  }
  return spec;
}

/**
 * Upload a class to its owner, live at once. The upload declares the class rather than migrating to
 * it (`WorkerExports`), so it makes the namespace where there is none and leaves the one there is: a
 * run never has to know which, nor whether an upload an earlier one had no answer to was taken.
 */
async function put(
  input: ObjectsInput,
  owner: ObjectOwner,
  upload: { readonly bindings: readonly WorkerBinding[]; readonly tag: string },
): Promise<void> {
  const { scope, bundleDir, bundle, logs, message } = input;
  const spec = specOf(bundle, owner.binding);
  await putScript(
    scope,
    owner.worker,
    workerForm(
      {
        main_module: spec.mainModule,
        compatibility_date: spec.compatibilityDate,
        compatibility_flags: spec.compatibilityFlags,
        bindings: upload.bindings,
        exports: { [DURABLE_OBJECT_EXPORT]: { type: 'durable-object', storage: 'sqlite' } },
        annotations: { 'workers/tag': upload.tag, 'workers/message': message },
        ...(logs && { observability: { enabled: true } }),
      },
      await moduleParts(bundleDir, owner.worker, spec),
    ),
  );
  await holdReach(scope, owner.worker, UNREACHED);
}

/**
 * Give each class of the build its code there, and what it is bound to, where it does not run that
 * already: an object keeps running through a deploy that changes nothing of its class. A class given
 * secrets is uploaded by every deploy, since nothing on the account says whether one has changed.
 */
export async function uploadObjects(input: ObjectsInput): Promise<ObjectChange> {
  const { scope, stores, logs, message } = input;
  const running = new Map<string, Running | undefined>();
  for (const { worker } of stores.objects) {
    running.set(worker, await runningIn(scope, worker));
  }
  const changed: Changed[] = [];
  const putBack = (): Promise<void> => putBackAll(scope, changed, message);
  const given: string[] = [];
  try {
    if (stores.objects.length > 1) {
      // Cloudflare refuses a binding to a class that is not there yet, and each class is bound to
      // the others: one that is new is first uploaded bound to itself alone.
      const fresh = stores.objects.filter(({ worker }) => running.get(worker) === undefined);
      for (const owner of fresh) {
        const alone = { ...input, stores: { ...stores, objects: [owner] } };
        const bindings = applicationBindings(alone, owner.worker);
        const tag = tagOf(specOf(input.bundle, owner.binding), bindings, logs);
        await put(input, owner, { bindings, tag });
      }
    }
    for (const owner of stores.objects) {
      const bindings = applicationBindings(input, owner.worker);
      const tag = tagOf(specOf(input.bundle, owner.binding), bindings, logs);
      const now = running.get(owner.worker);
      if (now?.tag === tag && input.secrets.size === 0) {
        continue;
      }
      if (now !== undefined) {
        // Before the upload, which may have been taken where its answer was lost.
        changed.push({ owner, before: now.deployment });
      }
      await put(input, owner, { bindings, tag });
      given.push(owner.binding);
    }
  } catch (error) {
    await putBack();
    throw error;
  }
  return { changed: given, putBack };
}

/** A class to go back to the version a deployment was deployed with, and what it runs now. */
export interface ObjectReturn extends Changed {
  readonly versionId: string;
}

/** The newest version an owner can be given traffic by that runs this code; nothing where none does. */
function newestWith(versions: readonly WorkerVersion[], tag: string): WorkerVersion | undefined {
  return versions
    .filter((version) => version.annotations?.['workers/tag']?.startsWith(tag) === true)
    .toSorted((a, b) => (b.number ?? 0) - (a.number ?? 0))[0];
}

/**
 * The classes that run other code now than a deployment was deployed with, and the version of each
 * that runs it. Refused where one is no longer to be had, as one of its Functions gone would be: the
 * deployment's Functions would talk to a class they were never built with.
 */
export async function objectsOf(
  scope: AccountScope,
  project: string,
  bundle: DeploymentBundle,
): Promise<readonly ObjectReturn[]> {
  const built = bundle.functions.durableObjects;
  if (built === undefined) {
    return [];
  }
  const returns: ObjectReturn[] = [];
  const classes = Object.entries(built);
  for (const [binding, spec] of classes) {
    const owner = { binding, worker: objectOwnerName(project, binding) };
    const now = await runningIn(scope, owner.worker);
    if (now === undefined) {
      throw new DeployRefusalError(
        `${owner.worker}, which keeps its Durable Object class ${binding}, is no longer on the account`,
        { code: 'bundle_invalid' },
      );
    }
    const tag = codeTag(spec);
    if (now.tag?.startsWith(tag) === true) {
      continue;
    }
    const version = newestWith(await listVersions(scope, owner.worker), tag);
    if (version === undefined) {
      throw new DeployRefusalError(
        `the code of its Durable Object class ${binding} is no longer among the versions of ${owner.worker} that can be given traffic`,
        { code: 'bundle_invalid' },
      );
    }
    returns.push({ owner, before: now.deployment, versionId: version.id });
  }
  return returns;
}

/** Give each class the version a deployment gone back to was deployed with. */
async function returnObjects(
  scope: AccountScope,
  returns: readonly ObjectReturn[],
  message: string,
): Promise<ObjectChange> {
  const changed: Changed[] = [];
  const putBack = (): Promise<void> => putBackAll(scope, changed, message);
  try {
    for (const { owner, before, versionId } of returns) {
      changed.push({ owner, before });
      await createDeployment(
        scope,
        owner.worker,
        [{ version_id: versionId, percentage: FULL }],
        message,
      );
    }
  } catch (error) {
    await putBack();
    throw error;
  }
  return { changed: changed.map(({ owner }) => owner.binding), putBack };
}

/**
 * Switch the edge with the classes changed for it: they are put back where the switch throws, and
 * where it ends with the edge serving the deployment it did before.
 */
export async function withObjects<T>(
  change: ObjectChange,
  switchEdge: () => Promise<T>,
  serves: (result: T) => boolean,
): Promise<T> {
  let result: T;
  try {
    result = await switchEdge();
  } catch (error) {
    await change.putBack();
    throw error;
  }
  if (!serves(result)) {
    await change.putBack();
  }
  return result;
}

/**
 * Switch the edge back to a deployment, its classes given back the versions it was deployed with
 * (`objectsOf`) just before, and those they ran where the edge does not switch.
 */
export async function switchBack(
  scope: AccountScope,
  to: {
    readonly deploymentId: string;
    readonly objects: readonly ObjectReturn[];
    /** What the versions made live again are noted as. */
    readonly message: string;
  },
  switchEdge: () => Promise<Activation>,
): Promise<Activation> {
  const change = await returnObjects(scope, to.objects, to.message);
  if (change.changed.length > 0) {
    say(
      `put ${change.changed.join(', ')} back to the code ${to.deploymentId} was deployed with; their data is as it was`,
    );
  }
  return withObjects(change, switchEdge, servesNew);
}
