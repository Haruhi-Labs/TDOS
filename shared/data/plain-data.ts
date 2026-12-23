export type PlainData = string | number | boolean | null | undefined | readonly PlainData[] | { readonly [key: string]: PlainData };
export type DeepReadonly<Value> = PlainData extends Value ? Value : { readonly [Key in keyof Value]: DeepReadonly<Value[Key]> };
type MutableCopy<Value> = PlainData extends Value ? Value : { -readonly [Key in keyof Value]: MutableCopy<Value[Key]> };
type DataShape<Value> = [Value] extends [PlainData] ? Value : Value extends (...args: never[]) => unknown ? never
  : Value extends object ? { [Key in keyof Value]: DataShape<Value[Key]> } : Value;

// 仅供已投影的普通数据使用；不接受实体、Map、Set 或循环对象。
export function copyPlainData<Value>(value: Value & DataShape<Value>): MutableCopy<Value>;
export function copyPlainData(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(copyPlainData);
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      const item = copyPlainData((value as Record<string, unknown>)[key]);
      // 协议数据中的同名键仍是普通数据，不得触发原型 setter。
      if (key === "__proto__") {
        Object.defineProperty(result, key, { value: item, enumerable: true, writable: true, configurable: true });
      } else result[key] = item;
    }
    return result;
  }
  return value;
}

// 差量快照会结构共享已冻结节点；跳过它们避免重复遍历历史数据。
export function freezePlainData<Value>(value: Value & DataShape<Value>): DeepReadonly<Value>;
export function freezePlainData(value: unknown): unknown {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) {
    const item = (value as Record<string, unknown>)[key];
    if (item && typeof item === "object") freezePlainData(item);
  }
  return Object.freeze(value);
}
