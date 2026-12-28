// @ts-check
// 隠し情報(サイコロ・山札・配り)のための乱数。
//
// **部屋の種(seed)から隠し情報を作ってはいけない。** 種は盤面や島を作るために
// クライアントへ渡っているうえ、伏せたとしても盤面そのものが公開なので、
// 同じ盤面になる種を総当たりで探せる。種から引いた出目や山札は、
// 種が分かった人には最後まで読めてしまう(実際、全員の手札まで再現できた)。
//
// だから種で決めるのは公開される盤面だけにして、隠すものは毎回ここから引く。

// 0..2^32-1 の整数。推測できない暗号用の乱数(Workers にも Node にもある)
export function secretU32() {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

// Fisher-Yates。元配列は変更しない。
// 1枚ごとに引くので、32ビットの状態を総当たりして並びを当てることもできない
/**
 * @template T
 * @param {T[]} arr
 * @param {() => number} [u32]
 * @returns {T[]}
 */
export function secretShuffle(arr, u32 = secretU32) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor((u32() / 4294967296) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
