import { installTemporaryFiles } from './temporary-files.mjs';

export function serveGoRoute(Go, module, routeId, request, environment = {}) {
  const headersReady = Promise.withResolvers();
  const cancellation = new AbortController();
  let cancelGo;
  let pendingWrite;
  let responseController;
  let inputReader;
  let isInputClosed = false;
  let isCommitted = false;
  let keepStreamAlive;
  const closeInput = async (reason) => {
    if (isInputClosed) return;
    isInputClosed = true;
    const closed = inputReader ? inputReader.cancel(reason) : request.body?.cancel(reason);
    try {
      await closed;
    } catch {
      // The upload may already have errored or been canceled by the client.
    } finally {
      inputReader?.releaseLock();
    }
  };
  const abort = (error) => {
    if (cancellation.signal.aborted) return;
    clearInterval(keepStreamAlive);
    cancellation.abort(error);
    void closeInput(error);
    responseController?.error(error);
    pendingWrite?.reject(error);
    pendingWrite = undefined;
    headersReady.reject(error);
    cancelGo?.();
  };
  const onAbort = () => abort(request.signal.reason);
  const exchange = {
    closeInput,
    commit(status, fields) {
      if (isCommitted || cancellation.signal.aborted) return;
      const headers = new Headers(fields);
      const isNoBody = request.method === 'HEAD' || [204, 205, 304].includes(status);
      const stream = isNoBody
        ? undefined
        : new ReadableStream({
            cancel(reason) {
              abort(reason ?? new Error('Response body canceled'));
            },
            pull(controller) {
              if (!pendingWrite) return;
              controller.enqueue(pendingWrite.chunk);
              pendingWrite.resolve();
              pendingWrite = undefined;
            },
            start(controller) {
              responseController = controller;
            },
          });
      // Go's ResponseWriter has already encoded the bytes under this Content-Encoding.
      const coding = headers.get('content-encoding');
      const isEncoded = coding !== null && coding.trim().toLowerCase() !== 'identity';
      const response = new Response(stream, {
        headers,
        status,
        ...(isEncoded && { encodeBody: 'manual' }),
      });
      if (stream) {
        // An SSE handler may wait only for r.Context().Done(). workerd treats a pending JS
        // promise with no outstanding I/O as hung, even with a listener on Request.signal.
        // Keep this invocation live until its Go handler returns or the reader disconnects.
        keepStreamAlive = setInterval(
          () => {
            // Only the pending timer is needed.
          },
          30 * 60 * 1000,
        );
      }
      isCommitted = true;
      headersReady.resolve(response);
    },
    hasBody: request.body !== null,
    headers: [...request.headers],
    method: request.method,
    onCancel(callback) {
      cancelGo = callback;
      if (cancellation.signal.aborted) callback();
    },
    async read() {
      cancellation.signal.throwIfAborted();
      if (isInputClosed || !request.body) return { done: true };
      inputReader ??= request.body.getReader();
      const result = await inputReader.read();
      // Canceling the reader on disconnect resolves an outstanding read with done: true.
      cancellation.signal.throwIfAborted();
      return result;
    },
    routeId,
    url: request.url,
    write(chunk) {
      if (cancellation.signal.aborted) return Promise.reject(cancellation.signal.reason);
      if (!responseController) return Promise.resolve();
      if (responseController.desiredSize > 0) {
        responseController.enqueue(chunk);
        return Promise.resolve();
      }
      const write = Promise.withResolvers();
      pendingWrite = { chunk, reject: write.reject, resolve: write.resolve };
      return write.promise;
    },
  };
  request.signal.addEventListener('abort', onAbort, { once: true });
  if (request.signal.aborted) onAbort();
  const finish = (error) => {
    clearInterval(keepStreamAlive);
    if (error) abort(error);
    else if (!isCommitted) abort(new Error('Go route returned without a response'));
    else if (!cancellation.signal.aborted) responseController?.close();
    cancelGo = undefined;
    void closeInput();
    request.signal.removeEventListener('abort', onAbort);
    cancellation.abort();
  };
  const serve = async () => {
    try {
      await runGo(Go, module, exchange, environment, cancellation);
    } catch (error) {
      finish(error);
      return;
    }
    finish();
  };
  if (request.signal.aborted) finish(request.signal.reason);
  else void serve();
  return headersReady.promise;
}

// One Go program per HTTP request. The imported WebAssembly.Module is the only WebAssembly state shared
// between requests. In particular stdout, goroutines, outstanding fetches and streams are local.
async function runGo(Go, module, exchange, environment, lifetime) {
  validateGoEnvironment(environment);
  const timers = new Set();
  const scope = {
    AbortController,
    Array,
    clearTimeout(timer) {
      timers.delete(timer);
      clearTimeout(timer);
    },
    console,
    crypto,
    Date,
    fetch(url, init) {
      const signal = init?.signal
        ? AbortSignal.any([lifetime.signal, init.signal])
        : lifetime.signal;
      // net/http.Client follows redirects itself. Give it each 3xx so CheckRedirect, replay
      // rules, and the removal of sensitive headers on a cross-origin hop run in Go.
      return fetch(url, { redirect: 'manual', ...init, signal });
    },
    Function,
    Headers,
    Object,
    performance,
    setTimeout(function_, delay) {
      const timer = setTimeout(() => {
        timers.delete(timer);
        function_();
      }, delay);
      timers.add(timer);
      return timer;
    },
    Symbol,
    TextDecoder,
    TextEncoder,
    Uint8Array,
    upwindHTTP: exchange,
  };
  const go = new Go(scope);
  go.env = environment;
  // A detached goroutine can leave a fetch callback queued even after main has returned. Go's
  // standard wrapper resumes the exited program in that case. Drop already-retired callbacks.
  const wrap = go._makeFuncWrapper.bind(go);
  go._makeFuncWrapper = (id) => {
    const invoke = wrap(id);
    // wasm_exec records the original JS callback receiver for syscall/js.FuncOf.
    return function (...arguments_) {
      // eslint-disable-next-line unicorn/no-this-outside-of-class -- preserve the callback receiver.
      if (!go.exited) return Reflect.apply(invoke, this, arguments_);
    };
  };
  const closeFiles = installTemporaryFiles(scope.fs ?? {}, lifetime.signal);
  let exitCode = 0;
  go.exit = (code) => {
    exitCode = code;
  };
  try {
    await go.run(new WebAssembly.Instance(module, go.importObject));
  } finally {
    closeFiles();
    for (const timer of timers) clearTimeout(timer);
  }
  if (exitCode !== 0) throw new Error('Go route exited with status ' + exitCode);
}

const encoder = new TextEncoder();

function validateGoEnvironment(environment) {
  // wasm_exec writes argv[0] = "js" plus the argument/environment vectors in 8 KiB below
  // the Go linker's first data address. Strings (including NUL) and pointers occupy 8-byte
  // slots. Reject before instantiating, without logging any environment name or value.
  let bytes = 32;
  for (const [name, value] of Object.entries(environment)) {
    const length = encoder.encode(name + '=' + value).byteLength + 1;
    bytes += 8 + Math.ceil(length / 8) * 8;
    if (bytes >= 8192) {
      throw new Error('Go Route Handler environment exceeds the 8 KiB js/wasm startup limit');
    }
  }
}
