// ゲームの外側(版の確認・オフライン用の Service Worker・ページのズーム抑止・章の巻き)
//
// 対戦にも島にも触らない。main.js が起動のときに1回ずつ呼ぶ。

// 端末が古い版を掴んだまま(特にPWA)にならないよう、配信中の版と照合する。
// タイトル画面でしか出さないので、対戦中に邪魔をすることはない。
async function checkForUpdate() {
  const tagEl = document.getElementById('build-tag');
  if (!tagEl) return;
  const current = tagEl.textContent.trim();
  if (current.includes('BUILD_ID')) return; // ローカル開発時は版が埋まっていない
  try {
    const res = await fetch(`./index.html?_=${Date.now()}`, { cache: 'no-store' });
    const latest = (await res.text()).match(/id="build-tag">([^<]*)</)?.[1]?.trim();
    if (latest && latest !== current) {
      tagEl.textContent = '🔄 新しい版があります — タップで更新';
      tagEl.dataset.act = 'reload-app';
      tagEl.classList.add('update');
    }
  } catch {
    // オフライン等は黙って諦める(次回起動で再確認される)
  }
}

// 起動時と、アプリを前面に戻したときに版を確認する(PWAは再読込されにくいため)
export function watchForUpdate(atTitle) {
  checkForUpdate();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && atTitle()) checkForUpdate();
  });
}

// iOS は user-scalable=no を無視してページのピンチズームを許可するため明示的に抑止する
// (盤面の2本指ピンチは OrbitControls のカメラズームとしてのみ機能させる)
export function guardPageZoom() {
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
  }
  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.scale !== undefined && e.scale !== 1) e.preventDefault();
    },
    { passive: false },
  );
}

// 畳んだ章を開いたとき、見出しを上へ寄せる。
//
// **開いた中身が画面の外へ伸びる。** 下のほうの章を叩くと本文は下へ伸びるので、
// そのままでは1行も見えない ── 自分で巻き直すことになる。
// 収まっているときは動かさない(勝手に飛ぶほうが気持ち悪い)。
//
// **toggle ではなく、見出しを叩いたことで拾う。** はじめ toggle を捕捉して
// いたら、**画面を組み立てた瞬間の `<details open>` でも飛んだ** ──
// 一覧を開くといきなり1つめの節まで巻かれて、上の説明と「ぜんぶ開く」が
// 画面の外にあった。叩いたときだけなら、そこと取り違えようがない。
export function scrollOpenedSections() {
  document.addEventListener('click', (e) => {
    const sum = e.target instanceof Element ? e.target.closest('summary') : null;
    const el = sum?.parentElement;
    if (!(el instanceof HTMLDetailsElement) || !el.matches('.rsec, .demo-sec')) return;
    const box = el.closest('.panel-scroll');
    if (!box || el.open) return;                 // 閉じるときは動かさない
    // 開いたあとの高さで測る(この時点ではまだ閉じている)
    requestAnimationFrame(() => {
      const r = el.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      if (r.bottom <= b.bottom) return;          // 収まっているなら動かさない
      box.scrollTo({ top: box.scrollTop + (r.top - b.top), behavior: 'smooth' });
    });
  });
}

// PWA: Service Worker 登録。
// updateViaCache: 'none' で sw.js の更新確認は常にネットワークへ。
// SW はネットワーク優先なので、オンライン時は必ず最新バージョンが表示される。
export function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    // 初回インストールか、更新かを見分けるために先に控えておく
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // 新しい SW が主導権を取った = コードが入れ替わった。
      // 読み込み済みの JS は古いままなので、一度だけ読み直す。
      if (!hadController || reloading) return; // 初回インストール時は不要
      reloading = true;
      location.reload();
    });

    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        // **失敗は黙って見送る。** オフラインでは必ず失敗するので、拾わないと
        // crash.js が「非同期処理でエラー」の帯を出してしまう(次の機会にまた確かめる)
        const check = () => reg.update().catch(() => {});
        check();
        setInterval(check, 30 * 60 * 1000); // 長時間開きっぱなし対策
        // ホーム画面アプリは前面に戻っただけで再読込されないので、そこでも確認する
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden) check();
        });
      })
      .catch((e) => console.warn('SW登録失敗:', e));
  }
}
