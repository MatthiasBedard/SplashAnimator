import { Bitmap, BitmapData, movieBitmap } from './bitmap';
import { core } from './core';
import { makeSymbol, type MovieClip } from './movieclip';

function find(name: string, kind: 'symbol' | 'bitmap' | 'sound'): number {
  const link = core.movie!.links[name];
  if (link?.[0] === kind) return link[1];
  const names = library.names(kind), what = { symbol: 'symbol', bitmap: 'picture', sound: 'sound' }[kind];
  throw Error(`The library has no ${what} with the link name "${name}".${names.length ? ` There is ${names.join(', ')}.` : ' Set a link name in the Library panel.'}`);
}
declare global {
  /** What `library.create` makes for each name. The script editor fills this in. */
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface LibraryItems {}
}
function create<K extends keyof LibraryItems>(name: K): LibraryItems[K];
function create<T = MovieClip>(name: string): T;
function create(name: string): unknown {
  const link = core.movie!.links[name];
  if (link?.[0] === 'bitmap') return new Bitmap(movieBitmap(link[1]));
  return makeSymbol(find(name, 'symbol'));
}
/** The movie's library, by link name. */
export const library = {
  /** Make an instance of a symbol: `const enemy = library.create('Enemy'); stage.addChild(enemy);` */
  create,
  /** The pixels of an imported picture. */
  bitmap: (name: string): BitmapData => movieBitmap(find(name, 'bitmap')),
  has: (name: string): boolean => name in core.movie!.links,
  /** Link names, of one kind if given. */
  names: (kind?: 'symbol' | 'bitmap' | 'sound'): string[] =>
    Object.keys(core.movie!.links).filter((name) => !kind || core.movie!.links[name][0] === kind).sort(),
};
