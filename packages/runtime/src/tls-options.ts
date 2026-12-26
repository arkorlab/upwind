import { Buffer } from 'node:buffer';
import tls from 'node:tls';

/**
 * `tls.connect()` for a client that passes what workerd has not implemented and does not need, and
 * for one that keeps the sessions it is told of. undici is both, and could reach no server over
 * HTTPS; `mysql2` is the first, and could reach none over TLS.
 *
 * workerd refuses a call that names an option it has not implemented (`The options.ALPNProtocols
 * option is not implemented`), so that nothing a client relies on is passed over in silence. The
 * call is made as the client wrote it, and made again without the option only where workerd refused
 * it and does, whatever it is told, at least what the option asks for:
 *
 * - **A list of protocols with HTTP/1.1 in it.** workerd's own connections offer a server none. A
 *   server that is offered none speaks HTTP/1.1, which a client that named `http/1.1` is ready for:
 *   undici names it on every connection it secures. A list without it stays refused, since its
 *   client would be answered in a protocol it did not ask for.
 * - **A check of the server's name that is Node.js's own, or that checks nothing.** workerd hands a
 *   client no certificate to check, and checks the name itself on every connection it secures:
 *   nothing a client passes turns that off. `mysql2` passes a check on every connection it secures,
 *   Node.js's own where it is asked to verify the name and one that checks nothing where it is not,
 *   which is its default. Either asks for no more than workerd does. A check of a client's own
 *   stays refused: it would not be run, and what it would have turned away would be let in. That
 *   is also why the refusal is not turned off for every check at once, which workerd has a flag for
 *   (`no_throw_on_not_implemented_tls_options`).
 * - **A certificate that need not be verified.** `rejectUnauthorized: false` is what many a hosting
 *   provider's documentation and many an answer have a client pass, to servers whose certificate
 *   any client could verify as well as to those with one of their own. workerd verifies every
 *   certificate, so the first kind is reached as it is on Node.js and the second is refused as it
 *   was, with what workerd says of the certificate where it said the option is not implemented.
 *   `node:https` on workerd already takes the option and verifies. The log says once that it did.
 *
 * And a session: workerd tells a client of one where it has none to tell of. It listens for the
 * address a connection is tried at, where Node.js listens for a session, and announces the port as
 * one. undici keeps a session by a weak reference, which a number cannot have (`WeakRef: invalid
 * target`). That is thrown where workerd has just secured the connection, once for each, into the
 * log as a rejection nobody handled, and before workerd has put away what later ends the connection
 * with `Client network socket disconnected before secure TLS connection was established`.
 */

type Connect = (...args: unknown[]) => tls.TLSSocket;

/** The protocol a server speaks to a client that offers it none. */
const UNASKED = 'http/1.1';

/** Whether a list of protocols has the one a server speaks unasked. */
function offersUnasked(protocols: unknown): boolean {
  return Array.isArray(protocols) && protocols.some((protocol) => String(protocol) === UNASKED);
}

/**
 * What a function that takes what it is passed by name alone is written as ahead of its body,
 * without its space: `(a,b)=>` and `a=>`, then `function(a,b)`, `function name(a,b)` and `name(a,b)`
 * ahead of a block. One that is `async` or a generator has more ahead of it, and returns what
 * Node.js takes for a refusal of the server.
 */
const ARROW = /^(?:\([\w$,.]*\)|[\w$]+)=>/u;
const NAMED = /^(?:function )?[\w$]*\([\w$,.]*\)(?=\{)/u;

/**
 * The bodies that return nothing, without their space: an expression that is nothing, or a block of
 * at most one statement that returns it. Anything more is a check, a comment included.
 */
const NOTHING = new Set([
  'null',
  'undefined',
  'void 0',
  '{return;}',
  '{return null;}',
  '{return null}',
  '{return undefined;}',
  '{return undefined}',
  '{return void 0;}',
  '{return void 0}',
  '{return}',
  '{}',
]);

/**
 * Whether `check` takes what it is passed and returns nothing, by its text: `function () { return
 * undefined; }` of `mysql2`, `() => undefined`, and what a minifier makes of them.
 */
function checksNothing(check: unknown): boolean {
  if (typeof check !== 'function') return false;
  const text = Function.prototype.toString
    .call(check)
    .replaceAll(/\s+/gu, ' ')
    .replaceAll(/ ?(?<mark>[(){};,]|=>) ?/gu, '$<mark>');
  const head = (ARROW.exec(text) ?? NAMED.exec(text))?.[0];
  return head !== undefined && NOTHING.has(text.slice(head.length));
}

/** Whether a check of the server's name asks for no more than workerd does of every server. */
function isCheckedAnyway(check: unknown): boolean {
  return check === tls.checkServerIdentity || checksNothing(check);
}

/**
 * Whether a value of `rejectUnauthorized` asks for less than workerd does, which verifies every
 * server: anything Node.js takes for `false`. workerd refuses each of them.
 */
function asksForLess(value: unknown): boolean {
  const verifies = Boolean(value);
  return !verifies;
}

/** For each option: whether workerd does, whatever it is told, at least what a value of it asks for. */
const DONE_ANYWAY = new Map<string, (value: unknown) => boolean>([
  ['ALPNProtocols', offersUnasked],
  ['checkServerIdentity', isCheckedAnyway],
  ['rejectUnauthorized', asksForLess],
]);

/** What the log is told, once for each Function that is running, of an option that was left out. */
const SAID = new Map([
  [
    'rejectUnauthorized',
    '`rejectUnauthorized: false` has no effect on Workers: the certificate of every server is verified, and a server whose certificate cannot be is refused',
  ],
]);

function say(option: string): void {
  const message = SAID.get(option);
  if (message === undefined) return;
  SAID.delete(option);
  // The Function's own log: a client that is refused over its certificate says nothing of why.
  // eslint-disable-next-line no-console
  console.warn(JSON.stringify({ level: 'warn', msg: `next-runtime: ${message}` }));
}

/** The option workerd names where it refuses a call for one it has not implemented. */
const NOT_IMPLEMENTED = /^The options\.(?<option>\w+) option is not implemented$/u;

function refusedOption(error: unknown): string | undefined {
  if (!(error instanceof Error) || !('code' in error)) return undefined;
  if (error.code !== 'ERR_OPTION_NOT_IMPLEMENTED') return undefined;
  return NOT_IMPLEMENTED.exec(error.message)?.groups?.['option'];
}

/** `argument` without `option`, where it is the options and has a value of it that is done anyway. */
function withoutDone(
  argument: unknown,
  option: string,
  doneAnyway: (value: unknown) => boolean,
): unknown {
  if (typeof argument !== 'object' || argument === null) return argument;
  if (!Object.hasOwn(argument, option)) return argument;
  const { [option]: value, ...rest } = argument as Readonly<Record<string, unknown>>;
  return doneAnyway(value) ? rest : argument;
}

/** `args` without `option`, or nothing where no argument has a value of it that is done anyway. */
function withoutOption(args: readonly unknown[], option: string): unknown[] | undefined {
  const doneAnyway = DONE_ANYWAY.get(option);
  if (doneAnyway === undefined) return undefined;
  const mended = args.map((argument) => withoutDone(argument, option, doneAnyway));
  return mended.some((argument, index) => argument !== args[index]) ? mended : undefined;
}

/**
 * `connect(...args)`, and where workerd refuses an option that is done anyway, the same without it.
 * Each further call has one option fewer, so there are no more calls than such options.
 */
function connectWithoutWhatIsDoneAnyway(connect: Connect, args: readonly unknown[]): tls.TLSSocket {
  try {
    return connect(...args);
  } catch (error) {
    const option = refusedOption(error);
    const mended = option === undefined ? undefined : withoutOption(args, option);
    if (option === undefined || mended === undefined) throw error;
    say(option);
    return connectWithoutWhatIsDoneAnyway(connect, mended);
  }
}

/** `socket`, telling of a session only what is one: Node.js hands a client its bytes. */
function withoutSessionsThatAreNone(socket: tls.TLSSocket): tls.TLSSocket {
  type Emit = (event: string | symbol, ...args: unknown[]) => boolean;
  const emit = socket.emit.bind(socket) as Emit;
  const value: Emit = (event, ...args) =>
    (event !== 'session' || Buffer.isBuffer(args[0])) && emit(event, ...args);
  Reflect.defineProperty(socket, 'emit', { value, configurable: true, writable: true });
  return socket;
}

export function installTlsOptions(): void {
  const native = Object.getOwnPropertyDescriptor(tls, 'connect');
  if (typeof native?.value !== 'function') return;
  const connect = native.value as Connect;
  const value: Connect = (...args) =>
    withoutSessionsThatAreNone(connectWithoutWhatIsDoneAnyway(connect, args));
  Reflect.defineProperty(tls, 'connect', { ...native, value });
}
