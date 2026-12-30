/**
 * The build goes where no default would look for it: a static site is judged and packaged from the
 * bundle the adapter writes, and never from here.
 *
 * @type {import('next').NextConfig}
 */
export default {
  distDir: 'build/site',
};
