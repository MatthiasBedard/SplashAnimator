import es5 from 'typescript/lib/lib.es5.d.ts?raw';
import core from 'typescript/lib/lib.es2015.core.d.ts?raw';
import collection from 'typescript/lib/lib.es2015.collection.d.ts?raw';
import iterable from 'typescript/lib/lib.es2015.iterable.d.ts?raw';
import symbol from 'typescript/lib/lib.es2015.symbol.d.ts?raw';
import wellKnownSymbols from 'typescript/lib/lib.es2015.symbol.wellknown.d.ts?raw';
import proxy from 'typescript/lib/lib.es2015.proxy.d.ts?raw';
import reflect from 'typescript/lib/lib.es2015.reflect.d.ts?raw';
import includes from 'typescript/lib/lib.es2016.array.include.d.ts?raw';
import arrayBuffer from 'typescript/lib/lib.es2017.arraybuffer.d.ts?raw';
import objectEntries from 'typescript/lib/lib.es2017.object.d.ts?raw';
import stringPadding from 'typescript/lib/lib.es2017.string.d.ts?raw';
import typedArrays from 'typescript/lib/lib.es2017.typedarrays.d.ts?raw';
import regexpFlags from 'typescript/lib/lib.es2018.regexp.d.ts?raw';
import arrayFlat from 'typescript/lib/lib.es2019.array.d.ts?raw';
import objectFromEntries from 'typescript/lib/lib.es2019.object.d.ts?raw';
import stringTrim from 'typescript/lib/lib.es2019.string.d.ts?raw';
import symbolDescription from 'typescript/lib/lib.es2019.symbol.d.ts?raw';
import bigint from 'typescript/lib/lib.es2020.bigint.d.ts?raw';
import numberLocale from 'typescript/lib/lib.es2020.number.d.ts?raw';
import stringMatchAll from 'typescript/lib/lib.es2020.string.d.ts?raw';
import matchAllSymbol from 'typescript/lib/lib.es2020.symbol.wellknown.d.ts?raw';
import stringReplaceAll from 'typescript/lib/lib.es2021.string.d.ts?raw';
import arrayAt from 'typescript/lib/lib.es2022.array.d.ts?raw';
import errorCause from 'typescript/lib/lib.es2022.error.d.ts?raw';
import objectHasOwn from 'typescript/lib/lib.es2022.object.d.ts?raw';
import regexpIndices from 'typescript/lib/lib.es2022.regexp.d.ts?raw';
import stringAt from 'typescript/lib/lib.es2022.string.d.ts?raw';

// The closed virtual hosts resolve no references. Bundle the synchronous
// ECMAScript declarations explicitly and leave browser APIs outside both workers.
export const frameStandardLibrary = [
  es5, core, collection, iterable, symbol, wellKnownSymbols, proxy, reflect, includes,
  arrayBuffer, objectEntries, stringPadding, typedArrays, regexpFlags, arrayFlat,
  objectFromEntries, stringTrim, symbolDescription, bigint, numberLocale, stringMatchAll,
  matchAllSymbol, stringReplaceAll, arrayAt, errorCause, objectHasOwn, regexpIndices, stringAt,
].join('\n');
