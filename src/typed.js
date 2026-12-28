// @ts-check
// Object.entries / keys の、キーの型を落とさない版。
//
// 素のままだと、資源ごとの枚数を並べてもキーがただの文字列になり、
// 綴り間違いを型で見つけられない。中身は素の関数そのもの。

/** @type {<K extends string, V>(o: Partial<Record<K, V>>) => [K, V][]} */
export const entriesOf = /** @type {any} */ (Object.entries);

/** @type {<K extends string>(o: Partial<Record<K, any>>) => K[]} */
export const keysOf = /** @type {any} */ (Object.keys);
