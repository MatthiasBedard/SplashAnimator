import type { Box, Mat } from '../movie';
import type { BitmapData } from './bitmap';
import { DisplayObject, growBox, type Picture, type View } from './display';

export interface TilemapOptions {
  /** One picture with all tiles side by side. */
  tiles: BitmapData;
  tileWidth: number;
  tileHeight?: number;
  /** Rows of tile numbers. 0 is empty, 1 is the first tile of the picture. */
  map: number[][];
  /** Tile numbers that stop bodies, or a function that decides. */
  solid?: number[] | ((tile: number) => boolean);
  /** Solid from above only. */
  platforms?: number[];
  /** Space between the tiles in the picture, and around them. */
  spacing?: number;
  margin?: number;
  /** Smooth when scaled. Off keeps pixel art crisp. */
  smoothing?: boolean;
}
/** Tiles per side of one painted block. */
const BLOCK = 16;

/** A level made of tiles. Only what is on the screen is drawn, in a few large pieces. */
export class Tilemap extends DisplayObject {
  readonly tileWidth: number;
  readonly tileHeight: number;
  private blocks = new Map<number, Block>();
  private solid: (tile: number) => boolean;
  private platforms: Set<number>;
  constructor(readonly options: TilemapOptions) {
    super();
    this.tileWidth = options.tileWidth;
    this.tileHeight = options.tileHeight ?? options.tileWidth;
    const { solid } = options, list = Array.isArray(solid) ? new Set(solid) : null;
    this.solid = typeof solid === 'function' ? solid : (tile) => !!list?.has(tile);
    this.platforms = new Set(options.platforms);
  }
  /**
   * Read a map saved as JSON by the Tiled editor. `layer` is a layer name or number.
   * `Tilemap.fromTiled(await loadJSON('level1.json'), library.bitmap('Tiles'), { solid: [1, 2] })`
   */
  static fromTiled(json: any, tiles: BitmapData, options: Partial<TilemapOptions> & { layer?: string | number } = {}): Tilemap {
    const layers = json.layers.filter((l: any) => l.type === 'tilelayer');
    const layer = typeof options.layer === 'string' ? layers.find((l: any) => l.name === options.layer) : layers[options.layer ?? 0];
    if (!Array.isArray(layer?.data)) throw Error('This Tiled map has no such tile layer, or it is compressed. Save it with the CSV tile format.');
    const first = json.tilesets?.[0]?.firstgid ?? 1, map: number[][] = [];
    for (let y = 0; y < layer.height; y++)
      map.push(layer.data.slice(y * layer.width, (y + 1) * layer.width).map((t: number) => (t ? (t & 0x1fffffff) - first + 1 : 0)));
    return new Tilemap({ tiles, tileWidth: json.tilewidth, tileHeight: json.tileheight, spacing: json.tilesets?.[0]?.spacing, margin: json.tilesets?.[0]?.margin, map, ...options });
  }
  get columns(): number { return this.options.map.reduce((most, row) => Math.max(most, row.length), 0); }
  get rows(): number { return this.options.map.length; }
  /** Tile number at a column and row; 0 outside the map. */
  getTile(column: number, row: number): number { return this.options.map[row]?.[column] ?? 0; }
  setTile(column: number, row: number, tile: number): void {
    const line = this.options.map[row];
    if (!line || line[column] === tile) return;
    line[column] = tile;
    const block = this.blocks.get(Math.floor(row / BLOCK) * 4096 + Math.floor(column / BLOCK));
    if (block) block.version++;
    this._touch();
  }
  /** Column and row at a point in the map's coordinates. */
  tileAt(x: number, y: number): { column: number; row: number; tile: number } {
    const column = Math.floor(x / this.tileWidth), row = Math.floor(y / this.tileHeight);
    return { column, row, tile: this.getTile(column, row) };
  }
  /** Is there a solid tile at a point in the map's coordinates? */
  isSolidAt(x: number, y: number): boolean { return this.solid(this.tileAt(x, y).tile); }
  /** @internal */
  *_solids(left: number, top: number, right: number, bottom: number): Generator<{ left: number; top: number; right: number; bottom: number; oneWay: boolean }> {
    const w = this.tileWidth, h = this.tileHeight, ox = this.x, oy = this.y;
    for (let row = Math.floor((top - oy) / h); row <= Math.floor((bottom - oy) / h); row++)
      for (let column = Math.floor((left - ox) / w); column <= Math.floor((right - ox) / w); column++) {
        const tile = this.getTile(column, row), oneWay = this.platforms.has(tile);
        if (tile && (oneWay || this.solid(tile)))
          yield { left: ox + column * w, top: oy + row * h, right: ox + (column + 1) * w, bottom: oy + (row + 1) * h, oneWay };
      }
  }
  /** @internal */
  _grow(into: Box, m: Readonly<Mat>): void { growBox(into, [0, 0, this.columns * this.tileWidth, this.rows * this.tileHeight], m); }
  /** @internal */ _hit(x: number, y: number): boolean { return this.tileAt(x, y).tile > 0; }
  /** @internal */
  _render(view: View): void {
    const across = Math.ceil(this.columns / BLOCK), down = Math.ceil(this.rows / BLOCK);
    for (let row = 0; row < down; row++)
      for (let column = 0; column < across; column++) {
        const key = row * 4096 + column;
        let block = this.blocks.get(key);
        if (!block) this.blocks.set(key, (block = new Block(this, column, row)));
        view.picture(block);
      }
  }
  /** @internal */
  _paint(ctx: CanvasRenderingContext2D, left: number, top: number): void {
    const { tiles, spacing = 0, margin = 0, smoothing } = this.options, w = this.tileWidth, h = this.tileHeight;
    const across = Math.max(1, Math.floor((tiles.width - margin * 2 + spacing) / (w + spacing))), source = tiles._canvas();
    ctx.imageSmoothingEnabled = smoothing ?? tiles.smoothing;
    // A hair of overlap closes the gaps between tiles at odd sizes.
    const m = ctx.getTransform(), whole = Number.isInteger(m.a * w) && Number.isInteger(m.d * h), more = whole ? 0 : 0.5 / m.a;
    for (let row = top; row < top + BLOCK; row++)
      for (let column = left; column < left + BLOCK; column++) {
        const tile = this.getTile(column, row) - 1;
        if (tile < 0) continue;
        ctx.drawImage(source, margin + (tile % across) * (w + spacing), margin + Math.floor(tile / across) * (h + spacing), w, h, column * w, row * h, w + more, h + more);
      }
  }
}
/** A square of tiles painted as one picture. */
class Block implements Picture {
  box: Box;
  version = 0;
  cache: unknown;
  constructor(private map: Tilemap, private column: number, private row: number) {
    const w = map.tileWidth * BLOCK, h = map.tileHeight * BLOCK;
    this.box = [column * w, row * h, Math.min(column * w + w, map.columns * map.tileWidth), Math.min(row * h + h, map.rows * map.tileHeight)];
  }
  paint(ctx: CanvasRenderingContext2D): void { this.map._paint(ctx, this.column * BLOCK, this.row * BLOCK); }
}
