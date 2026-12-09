/* eslint-disable security/detect-non-literal-fs-filename -- temporary() confines request paths to workerd’s private /tmp. */
import fs from 'node:fs';
import path from 'node:path';

// Go's js/wasm syscalls take Node-style callbacks. workerd's /tmp is request-local and
// memory-backed, but its descriptor table belongs to the isolate. Retire every descriptor
// this invocation opens, including files a failing or canceled handler leaves open.
export function installTemporaryFiles(guest, signal) {
  const descriptors = new Set();
  let isRetired = false;
  function owned(fd) {
    if (!descriptors.has(fd))
      throw Object.assign(new Error('Bad file descriptor'), { code: 'EBADF' });
    return fd;
  }
  function close(fd) {
    fs.closeSync(owned(fd));
    descriptors.delete(fd);
  }
  function retire() {
    isRetired = true;
    for (const fd of descriptors) close(fd);
    signal.removeEventListener('abort', retire);
  }
  const writeOutput = guest.write;
  Object.assign(guest, {
    close(fd, callback) {
      result(callback, () => close(fd));
    },
    constants: fs.constants,
    fstat(fd, callback) {
      result(callback, () => fs.fstatSync(owned(fd)));
    },
    lstat(file, callback) {
      result(callback, () => fs.lstatSync(temporary(file)));
    },
    open(file, flags, mode, callback) {
      result(callback, () => {
        if (isRetired) throw Object.assign(new Error('Request ended'), { code: 'EBADF' });
        const fd = fs.openSync(temporary(file), flags, mode);
        descriptors.add(fd);
        return fd;
      });
    },
    read(fd, buffer, offset, length, position, callback) {
      // Go passes null for the current file offset. workerd accepts an omitted position.
      result(callback, () =>
        fs.readSync(owned(fd), buffer, { length, offset, position: position ?? undefined }),
      );
    },
    readdir(file, callback) {
      result(callback, () => fs.readdirSync(temporary(file)));
    },
    stat(file, callback) {
      result(callback, () => fs.statSync(temporary(file)));
    },
    unlink(file, callback) {
      result(callback, () => fs.unlinkSync(temporary(file)));
    },
    write(fd, buffer, offset, length, position, callback) {
      if (fd === 1 || fd === 2) {
        writeOutput.call(guest, fd, buffer, offset, length, position, callback);
        return;
      }
      result(callback, () => fs.writeSync(owned(fd), buffer, offset, length, position));
    },
  });
  signal.addEventListener('abort', retire, { once: true });
  if (signal.aborted) retire();
  return retire;
}
function result(callback, operation) {
  let value;
  try {
    value = operation();
  } catch (error) {
    callback(error);
    return;
  }
  // eslint-disable-next-line unicorn/no-null -- Go syscall.fsCall checks for a JS null error.
  callback(null, value);
}

function temporary(file) {
  const target = path.posix.resolve('/', file);
  // eslint-disable-next-line sonarjs/publicly-writable-directories -- workerd scopes this directory to the current request.
  if (target !== '/tmp' && !target.startsWith('/tmp/')) {
    throw Object.assign(new Error('Temporary files must be under /tmp'), { code: 'ENOSYS' });
  }
  return target;
}
