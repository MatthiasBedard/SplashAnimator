import { isImmutableSnapshot } from '../../document/src/immutable-snapshot';

const immutableStamps = new WeakMap<object, string>();
export function selectionTrajectoryStamp(value: unknown): string {
  if (isImmutableSnapshot(value)) {
    const cached = immutableStamps.get(value);
    if (cached !== undefined) return cached;
  }
  const data = (item: unknown): unknown => {
    if (item === null) return ['null'];
    if (typeof item === 'number' && !Number.isFinite(item))
      throw Error('Selection trajectories contain nonfinite original values.');
    if (item && typeof item === 'object') {
      const fields = Object.getOwnPropertyDescriptors(item);
      return [
        Array.isArray(item) ? ['array', item.length] : ['object'],
        Object.keys(item).map((key) => {
          const field = fields[key];
          // A final callback must not install a getter whose execution changes
          // source ownership after the final source read has already passed.
          if (!field || !Object.hasOwn(field, 'value'))
            throw Error('Selection trajectory ownership requires data fields.');
          return [key, data(field.value)];
        }),
      ];
    }
    if (!['undefined', 'string', 'number', 'boolean'].includes(typeof item))
      throw Error('Selection trajectories require serializable original data.');
    return [typeof item, item];
  };
  const stamp = JSON.stringify(data(value));
  if (isImmutableSnapshot(value)) immutableStamps.set(value, stamp);
  return stamp;
}
