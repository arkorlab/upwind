/**
 * What a CLI may upload as a Worker, and that upload written out again.
 *
 * A Worker's bindings are what it can reach, and one uploaded here holds an application's own code.
 * So the configuration is held to what a test application needs: its own stores, its own Workers,
 * and values. Everything is named that is let through, and the rest is refused by not being named —
 * a binding this has never heard of may reach the whole account, as the Images binding does, which
 * lists, writes and deletes every image the account keeps
 * (https://developers.cloudflare.com/images/storage/binding/).
 *
 * The form is parsed and then built again rather than passed on. What was checked is then what is
 * sent, whatever two readers of one multipart body might disagree about.
 */

/** Refused, and why: said to the CLI, and counted against the run. */
export class RefusedUploadError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'RefusedUploadError';
  }
}

/** What an application may bind: whether a name of each kind is its own. */
export interface OwnResources {
  readonly script: (name: string) => boolean;
  readonly kv: (id: string) => boolean;
  readonly bucket: (name: string) => boolean;
}

const METADATA = 'metadata';
/** The part beside the metadata a remote preview says where it is served in. */
const SESSION = 'wrangler-session-config';

type Fields = Readonly<Record<string, unknown>>;

function fieldsOf(value: unknown, what: string): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RefusedUploadError(`${what} is not an object`);
  }
  return value as Fields;
}

function itemsOf(value: unknown, what: string): readonly unknown[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new RefusedUploadError(`${what} is not a list`);
  }
  return value;
}

/** Refuse any field that is not among those named: what it does would otherwise go unseen. */
function only(fields: Fields, names: readonly string[], what: string): void {
  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined && !names.includes(name)) {
      throw new RefusedUploadError(`${what} has ${name}, which is not let through`);
    }
  }
}

/** Every field an upload's metadata may have that says nothing of what the Worker reaches. */
const PLAIN_METADATA = [
  'annotations',
  'body_part',
  'cache_options',
  'compatibility_date',
  'compatibility_flags',
  'code_update_strategy',
  'keep_assets',
  'limits',
  'main_module',
  'package_dependencies',
  'placement',
  'tags',
] as const;

/** The bindings that hold a value of the upload's own, or reach nothing but it. */
const VALUE_BINDINGS: ReadonlySet<unknown> = new Set([
  'assets',
  'data_blob',
  'json',
  'plain_text',
  'secret_text',
  'text_blob',
  'version_metadata',
  'wasm_module',
]);

/** A binding that names something, held to a name of the application's own. */
function checkReach(type: unknown, binding: Fields, own: OwnResources): void {
  const named = (field: string): string => {
    const value = binding[field];
    if (typeof value !== 'string') {
      throw new RefusedUploadError(`a ${String(type)} binding has no ${field}`);
    }
    return value;
  };
  switch (type) {
    case 'kv_namespace': {
      only(binding, ['type', 'name', 'namespace_id'], 'a KV binding');
      if (!own.kv(named('namespace_id'))) {
        throw new RefusedUploadError(
          'a KV binding names a namespace this application did not make',
        );
      }
      return;
    }
    case 'r2_bucket': {
      only(binding, ['type', 'name', 'bucket_name'], 'an R2 binding');
      if (!own.bucket(named('bucket_name'))) {
        throw new RefusedUploadError("an R2 binding names a bucket that is not this application's");
      }
      return;
    }
    case 'service': {
      only(
        binding,
        ['type', 'name', 'service', 'entrypoint', 'props', 'environment'],
        'a service binding',
      );
      if (!own.script(named('service'))) {
        throw new RefusedUploadError(
          "a service binding names a Worker that is not this application's",
        );
      }
      return;
    }
    case 'durable_object_namespace': {
      only(
        binding,
        ['type', 'name', 'class_name', 'script_name', 'environment'],
        'a Durable Object binding',
      );
      if (binding['script_name'] !== undefined && !own.script(named('script_name'))) {
        throw new RefusedUploadError(
          "a Durable Object binding names a Worker that is not this application's",
        );
      }
      return;
    }
    default: {
      throw new RefusedUploadError(`a binding of type ${String(type)} is not let through`);
    }
  }
}

function checkBindings(metadata: Fields, own: OwnResources, preview: boolean): void {
  const bindings = itemsOf(metadata['bindings'], 'bindings');
  for (const entry of bindings) {
    const binding = fieldsOf(entry, 'a binding');
    const { type } = binding;
    if (type === 'inherit') {
      // What the Worker's last version had, which was checked when it was uploaded — unless this is
      // a preview, whose Worker is not the application's and may be somebody else's.
      only(binding, ['type', 'name'], 'an inherited binding');
      if (preview) {
        throw new RefusedUploadError('a preview may not inherit a binding');
      }
      continue;
    }
    if (!VALUE_BINDINGS.has(type)) {
      checkReach(type, binding, own);
    }
  }
}

/** One migration's steps: Durable Object classes of the Worker's own, and none taken from another. */
function checkMigrations(value: unknown): void {
  if (value === undefined || value === null) {
    return;
  }
  const classes = ['new_classes', 'new_sqlite_classes', 'deleted_classes', 'renamed_classes'];
  const migrations = fieldsOf(value, 'migrations');
  only(migrations, ['old_tag', 'new_tag', 'steps', ...classes], 'a migration');
  const steps = itemsOf(migrations['steps'], 'steps');
  for (const entry of steps) {
    const what = 'a step of a migration';
    only(fieldsOf(entry, what), classes, what);
  }
}

export interface UploadRules {
  readonly own: OwnResources;
  /** Whether this is a remote preview: a Worker's code run for a while, under no Worker's name. */
  readonly preview: boolean;
}

/** An upload's metadata, checked, as it is to be sent; what is refused is thrown. */
export function checkMetadata(value: unknown, rules: UploadRules): Fields {
  const what = 'the metadata';
  const metadata = fieldsOf(value, what);
  only(
    metadata,
    [
      ...PLAIN_METADATA,
      'assets',
      'bindings',
      'keep_bindings',
      'logpush',
      'migrations',
      'streaming_tail_consumers',
      'tail_consumers',
    ],
    what,
  );
  checkBindings(metadata, rules.own, rules.preview);
  checkMigrations(metadata['migrations']);
  if (metadata['logpush'] === true) {
    throw new RefusedUploadError("logpush sends a Worker's logs where the account sends them");
  }
  for (const field of ['tail_consumers', 'streaming_tail_consumers']) {
    if (itemsOf(metadata[field], field).length > 0) {
      throw new RefusedUploadError(`${field} names another Worker`);
    }
  }
  if (metadata['assets'] !== undefined && metadata['assets'] !== null) {
    only(fieldsOf(metadata['assets'], 'assets'), ['jwt', 'config'], 'assets');
  }
  if (rules.preview) {
    // The variables and secrets of whichever Worker has the preview's name. wrangler asks to keep
    // them in every preview it makes, whoever started it, so this is left out rather than refused.
    const asked = Object.entries(metadata).filter(([name]) => name !== 'keep_bindings');
    return Object.fromEntries(asked);
  }
  return metadata;
}

function parsed(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new RefusedUploadError(`${what} is not JSON`);
  }
}

/** Where a preview is served: on `workers.dev`, and on no route of a zone. */
function sessionOf(text: string): string {
  const what = "a preview's session";
  const session = fieldsOf(parsed(text, what), what);
  only(session, ['workers_dev', 'minimal_mode'], what);
  return JSON.stringify(session);
}

async function textOf(part: FormDataEntryValue): Promise<string> {
  return typeof part === 'string' ? part : part.text();
}

/** The upload checked, and built again from what was checked. */
export async function rebuiltUpload(
  body: Uint8Array<ArrayBuffer>,
  contentType: string,
  rules: UploadRules,
): Promise<FormData> {
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
    throw new RefusedUploadError('an upload is a multipart form');
  }
  let form: FormData;
  try {
    form = await new Response(body, { headers: { 'content-type': contentType } }).formData();
  } catch (error) {
    throw new RefusedUploadError('the form could not be read', { cause: error });
  }
  const rebuilt = new FormData();
  for (const [name, part] of form) {
    // One part a name: of two, which is read is the reader's to choose.
    if (rebuilt.has(name)) {
      throw new RefusedUploadError(`two parts are called ${name}`);
    }
    if (name === METADATA) {
      const metadata = checkMetadata(parsed(await textOf(part), 'the metadata'), rules);
      rebuilt.set(name, new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    } else if (name === SESSION && rules.preview) {
      rebuilt.set(name, sessionOf(await textOf(part)));
    } else if (typeof part === 'string') {
      rebuilt.set(name, part);
    } else {
      rebuilt.set(name, part, part.name);
    }
  }
  if (!rebuilt.has(METADATA)) {
    throw new RefusedUploadError('the form has no metadata');
  }
  return rebuilt;
}
