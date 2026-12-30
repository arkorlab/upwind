import path from 'node:path';

/**
 * The modules of a build, each by a name that is the same in every checkout of a repository. What is
 * kept of a build for the ones after it names them so, and a build of another checkout finds its own.
 *
 * A file is named by where it is from the build's directory. A module that a plugin makes up has the
 * same id everywhere, but for one that says which file it was made for, whose path is in it
 * (`\0upwind-database-pool:pg:require:/project/node_modules/pg/lib/index.js`): of that id, the path is
 * replaced by where the file is.
 */
export interface Places {
  /** What the module of an id is called everywhere. */
  of(id: string): string;
  /** The id, in this build, of the module that is called that. */
  at(place: string): string;
}

/** What the name of a module that a plugin makes up begins with, and what is before a place in one. */
const MADE_UP = '\0';
/** Where the path of a file begins in the id of such a module. */
const FILE_IN_ID = /:(?=\/|[A-Za-z]:[/\\])/u;

/** The places of a build whose directory is `distDir`. */
export function placesIn(distDir: string): Places {
  const placeOf = (file: string): string => path.relative(distDir, file).split(path.sep).join('/');
  return {
    of(id) {
      if (path.isAbsolute(id)) return placeOf(id);
      const at = id.search(FILE_IN_ID) + 1;
      const file = at === 0 ? '' : `${MADE_UP}${placeOf(id.slice(at))}`;
      return `${MADE_UP}${at === 0 ? id : id.slice(0, at)}${file}`;
    },
    at(place) {
      if (!place.startsWith(MADE_UP)) return path.resolve(distDir, place);
      const id = place.slice(1);
      // The id may begin so itself.
      const at = id.indexOf(MADE_UP, 1);
      return at === -1 ? id : `${id.slice(0, at)}${path.resolve(distDir, id.slice(at + 1))}`;
    },
  };
}
