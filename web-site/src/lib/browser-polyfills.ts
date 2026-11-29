// Of the APIs in Next.js 16.4's client polyfill, only URL.canParse is missing
// in some supported browsers, including Chrome 111 and Firefox 111.
if (typeof URL.canParse !== 'function') {
  URL.canParse = (input, base) => {
    try {
      return Boolean(new URL(input, base));
    } catch {
      return false;
    }
  };
}
