(() => {
  'use strict';

  /* ---------- 状態 ---------- */
  const KEY = 'pcdojo.v1';
  let store;
  try { store = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { store = {}; }
  store.done = store.done || {};
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* 保存できなくても遊べる */ } };

  const platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || navigator.userAgent;
  let os = store.os || (/mac|iphone|ipad/i.test(platform) ? 'mac' : 'win');
  let sound = false;
  let ctl = null;      // いまのミッションのイベントをまとめて外す
  let solved = false;
  const app = document.getElementById('app');
  const $ = (s, r = document) => r.querySelector(s);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- 音 ---------- */
  let ac;
  const SFX = {
    tap: [[520, 0, .06]],
    enter: [[98, 0, .18], [98, .2, .18], [131, .42, .5], [196, .42, .5]],
    ok: [[660, 0, .1], [880, .09, .1], [1320, .18, .22]],
    clear: [[523, 0, .12], [659, .12, .12], [784, .24, .12], [1047, .36, .4], [784, .36, .4]],
  };
  function sfx(name) {
    if (!sound) return;
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state === 'suspended') ac.resume();
      const t = ac.currentTime;
      for (const [f, at, dur] of SFX[name]) {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'triangle'; o.frequency.value = f;
        g.gain.setValueAtTime(.0001, t + at);
        g.gain.exponentialRampToValueAtTime(.16, t + at + .015);
        g.gain.exponentialRampToValueAtTime(.0001, t + at + dur);
        o.connect(g).connect(ac.destination);
        o.start(t + at); o.stop(t + at + dur + .02);
      }
    } catch { /* 音が出せない環境は無視 */ }
  }

  /** 「たのもー！」の声。10種類からランダムに1つ鳴らす（同じ声が続かないようにする） */
  const VOICE_COUNT = 10;
  let voices = null, lastVoice = -1;
  function loadVoices() {
    if (voices) return;
    voices = Array.from({ length: VOICE_COUNT }, (_, i) => {
      const a = new Audio(`./voice/tanomo-${String(i + 1).padStart(2, '0')}.m4a`);
      a.preload = 'auto';
      return a;
    });
  }
  function shout() {
    if (!sound) return;
    try {
      loadVoices();
      let i = Math.floor(Math.random() * (lastVoice < 0 ? VOICE_COUNT : VOICE_COUNT - 1));
      if (lastVoice >= 0 && i >= lastVoice) i++;
      lastVoice = i;
      const a = voices[i];
      a.currentTime = 0;
      const p = a.play(); if (p) p.catch(() => {});
    } catch { /* 再生できない環境は無視 */ }
  }

  /* ---------- キーと指の図 ---------- */
  const KEYS = {
    MOD: { win: ['Ctrl', '', 'control'], mac: ['⌘', 'command', 'meta'] },
    CTRL: { win: ['Ctrl', '', 'control'], mac: ['⌃', 'control', 'control'] },
    ALT: { win: ['Alt', '', 'alt'], mac: ['⌥', 'option', 'alt'] },
    WIN: { win: ['⊞', 'Windows', 'meta'], mac: ['⊞', 'Windows', 'meta'] },
    SHIFT: { win: ['Shift', '', 'shift'], mac: ['⇧', 'shift', 'shift'] },
    '←': ['←', '', 'arrowleft'], '→': ['→', '', 'arrowright'], '↑': ['↑', '', 'arrowup'],
    '＋': ['＋', '', '+'], 'ー': ['ー', '', '-'],
  };
  const keyInfo = k => {
    const v = KEYS[k];
    if (!v) return [k, '', k.toLowerCase()];
    return Array.isArray(v) ? v : v[os];
  };
  /** 文中に出す小さいキー表記 */
  const K = (...ks) => ks.map(k => { const [t, sub] = keyInfo(k); return `<kbd>${sub && t.length === 1 ? `${sub} ${t}` : t}</kbd>`; }).join('+');
  const combo = ks => `<div class="combo">${ks.map(k => { const [t, sub, id] = keyInfo(k); return `<span class="key" data-k="${id}">${t}${sub ? `<small>${sub}</small>` : ''}</span>`; }).join('<span>+</span>')}</div>`;
  const pad = (n, type) => `<div class="pad ${type}" role="img" aria-label="トラックパッドでの指${n}本の動き"><div class="f">${'<i></i>'.repeat(n)}</div></div>`;
  const pick = v => (v && typeof v === 'object' && !Array.isArray(v) && 'win' in v) ? v[os] : v;
  const val = v => { v = pick(v); return typeof v === 'function' ? v() : v; };

  addEventListener('keydown', e => lightKeys(e, true));
  addEventListener('keyup', e => lightKeys(e, false));
  addEventListener('blur', () => document.querySelectorAll('.key.down').forEach(k => k.classList.remove('down')));
  function lightKeys(e, on) {
    const k = (e.key || '').toLowerCase();
    document.querySelectorAll('.key[data-k]').forEach(el => {
      const id = el.dataset.k;
      if (id === k || (id === '+' && (k === ';' || k === '=')) || (id === 'meta' && k === 'os')) el.classList.toggle('down', on);
      // Mac は ⌘ を押している間ほかのキーの keyup が来ないので、⌘ を離したら全部戻す
      if (!on && (k === 'meta' || k === 'control')) el.classList.remove('down');
    });
  }

  /* ---------- 判定の小道具 ---------- */
  const isMod = e => e.ctrlKey || e.metaKey;
  const selectAllIn = el => { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };
  /** 入力欄の外で Ctrl+A されたら、ページ全体ではなく練習用の文章だけを選ぶ */
  function scopeSelectAll(el, signal, onDone) {
    document.addEventListener('keydown', e => {
      if (!isMod(e) || e.key.toLowerCase() !== 'a' || (e.target.matches && e.target.matches('input, textarea'))) return;
      e.preventDefault(); selectAllIn(el); if (onDone) onDone();
    }, { signal });
  }
  function awayAndBack(ok, signal) {
    let away = false;
    addEventListener('blur', () => { away = true; }, { signal });
    addEventListener('focus', () => { if (away) ok(); }, { signal });
    document.addEventListener('visibilitychange', () => { if (document.hidden) away = true; else if (away) ok(); }, { signal });
  }
  function onZoom(dir, ok, signal) {
    let base = devicePixelRatio;
    addEventListener('resize', () => {
      const d = devicePixelRatio;
      if (dir > 0 ? d > base + .01 : d < base - .01) ok();
      base = d;
    }, { signal });
  }

  /* ---------- ミッション ---------- */
  const MEMO = 'あしたの商談メモ：10時にA社を訪問。見積書と会社案内を忘れずに持っていく。';

  const DOJOS = [
    {
      id: 'copy', name: 'コピペ道場', desc: 'コピー・貼り付け・全部選択。いちばん使う基本の5つのキー。',
      missions: [
        {
          id: 'c1', title: '文章をぜんぶ選ぶ',
          lead: () => `${K('MOD')} を押したまま ${K('A')} をポンと押すと、文章がまるごと選ばれます。`,
          keys: [['MOD', 'A']],
          tip: 'A は All（ぜんぶ）の A。長い文章をマウスでなぞらなくても一瞬です。',
          setup(area, ok, signal) {
            area.innerHTML = `<div class="sheet"><p>むかしむかし、あるところに、パソコンが苦手な営業さんがいました。</p><p>文章を選ぶたびに、はじからはじまで一生けんめいなぞっていましたが、ある日「ぜんぶ選ぶ」わざを知ったのです。</p></div>`;
            scopeSelectAll($('.sheet', area), signal, ok);
          },
        },
        {
          id: 'c2', title: '合言葉をコピーする',
          lead: () => `下の合言葉を選んで（なぞっても、${K('MOD', 'A')} でもOK）、${K('MOD', 'C')} でコピー。`,
          keys: [['MOD', 'C']],
          tip: 'C は Copy の C。コピーしたものは、次に何かをコピーするまでPCが覚えています。',
          setup(area, ok, signal) {
            area.innerHTML = `<div class="sheet big">ひらけゴマ</div>`;
            scopeSelectAll($('.sheet', area), signal);
            document.addEventListener('copy', () => { if (getSelection().toString().trim()) ok(); }, { signal });
          },
        },
        {
          id: 'c3', title: '貼り付ける',
          lead: () => `さっきコピーした合言葉を、下の欄をクリックしてから ${K('MOD', 'V')} で貼り付け。`,
          keys: [['MOD', 'V']],
          tip: 'V は C のとなりのキー。「コピーのとなりが貼り付け」と覚えるとラクです。',
          setup(area, ok, signal) {
            area.innerHTML = `<p class="cap">まだコピーしていない人は、これをコピーしてね →　<span class="sheet" style="padding:2px 10px">ひらけゴマ</span></p><input class="field" type="text" placeholder="ここをクリックして、貼り付け" aria-label="貼り付け欄" autocomplete="off">`;
            const f = $('.field', area);
            f.addEventListener('paste', () => setTimeout(() => { if (f.value.trim()) ok(); }), { signal });
          },
        },
        {
          id: 'c4', title: '切り取る',
          lead: () => `欄の中の文を選んで ${K('MOD', 'X')}。コピーと同時に、元の文が消えます。`,
          keys: [['MOD', 'X']],
          tip: 'X はハサミの形。切り取った文は、貼り付け（V）で別の場所に移せます。',
          setup(area, ok, signal) {
            area.innerHTML = `<input class="field" type="text" value="この文は別の場所に移したい" aria-label="切り取る文">`;
            $('.field', area).addEventListener('cut', () => ok(), { signal });
          },
        },
        {
          id: 'c5', title: 'まちがいを元に戻す',
          lead: () => `大事なメモが消えてしまった…！ あわてず ${K('MOD', 'Z')} で元に戻そう。`,
          keys: [['MOD', 'Z']],
          tip: '消しすぎた、変なところに貼った、というときはまず Z。たいていの操作は1つ前に戻せます。',
          setup(area, ok, signal) {
            area.innerHTML = `<textarea class="field" rows="2" readonly aria-label="メモ">${MEMO}</textarea>`;
            const f = $('.field', area);
            const t = setTimeout(() => { f.value = ''; f.placeholder = '（消えてしまった…）'; f.classList.add('shake'); }, 900);
            signal.addEventListener('abort', () => clearTimeout(t));
            document.addEventListener('keydown', e => {
              if (!isMod(e) || e.key.toLowerCase() !== 'z' || f.value) return;
              e.preventDefault(); f.value = MEMO; ok();
            }, { signal });
          },
        },
        {
          id: 'c6', title: '合わせわざ：まるごと写す',
          lead: () => `左のメモを右の欄にそっくり写そう。左をクリック → ${K('MOD', 'A')} → ${K('MOD', 'C')} → 右をクリック → ${K('MOD', 'V')}。`,
          keys: [['MOD', 'A'], ['MOD', 'C'], ['MOD', 'V']],
          tip: 'メールの文面や住所を別の画面に写すときの定番の流れです。打ち直すより速くて、打ちまちがいもありません。',
          setup(area, ok, signal) {
            area.innerHTML = `<div class="two"><textarea class="field" rows="4" readonly aria-label="元のメモ">${MEMO}</textarea><span>→</span><textarea class="field" rows="4" placeholder="ここに貼り付け" aria-label="写す先"></textarea></div>`;
            const to = area.querySelectorAll('.field')[1];
            to.addEventListener('input', () => { if (to.value.trim() === MEMO) ok(); }, { signal });
          },
        },
      ],
    },
    {
      id: 'pad', name: 'トラックパッド道場', desc: '2本指スクロール、右クリック、拡大。指の使い方でぐっと楽になります。',
      missions: [
        {
          id: 't1', title: '2本指でスクロール',
          lead: 'トラックパッドに指を2本のせて、上下にすべらせよう。はじのバーをつかまなくても動かせます。いちばん下の宝箱まで進もう。',
          gesture: [2, 'updown'],
          tip: '長いページや資料は、これでスイスイ読めます。カーソルをのせた場所がスクロールされます。',
          setup(area, ok, signal) {
            area.innerHTML = `<div class="scroller" tabindex="0" aria-label="スクロールの練習"><div class="tall"><span>↓ この枠の上で、2本指をすべらせる ↓</span><span>その調子！</span><span>もう少し下</span><span>あとちょっと</span><span class="goal">宝箱、発見！</span></div></div>`;
            const s = $('.scroller', area);
            s.addEventListener('scroll', () => { if (s.scrollTop + s.clientHeight >= s.scrollHeight - 4) ok(); }, { signal });
          },
        },
        {
          id: 't2', title: '横にもスクロール',
          lead: '2本指を左右にすべらせると、横にも動かせます。右はじのゴールまで進もう。',
          gesture: [2, 'side'],
          tip: '横に長い表（Excel やスプレッドシート）を見るときに便利です。',
          setup(area, ok, signal) {
            area.innerHTML = `<div class="scroller x" tabindex="0" aria-label="横スクロールの練習"><div class="wide"><span>→ 2本指を左右にすべらせる →</span><span>1月</span><span>2月</span><span>3月</span><span class="goal">ゴール！</span></div></div>`;
            const s = $('.scroller', area);
            s.addEventListener('scroll', () => { if (s.scrollLeft + s.clientWidth >= s.scrollWidth - 4) ok(); }, { signal });
          },
        },
        {
          id: 't3', title: '2本指で右クリック',
          lead: {
            win: '下の枠にカーソルをのせて、2本指で同時にトンとタップ。（トラックパッドの右下を押してもOK）',
            mac: () => `下の枠にカーソルをのせて、2本指で同時に押す。（${K('CTRL')} を押しながらクリックでもOK）`,
          },
          gesture: [2, 'tap'],
          tip: '右クリックは「その場でできること一覧」を出す操作。コピーや貼り付けもここから選べます。',
          setup(area, ok, signal) {
            area.innerHTML = `<div class="hit">ここで右クリック</div>`;
            const hit = $('.hit', area);
            hit.addEventListener('contextmenu', e => {
              e.preventDefault();
              const r = hit.getBoundingClientRect();
              hit.querySelectorAll('.menu').forEach(m => m.remove());
              hit.insertAdjacentHTML('beforeend', `<div class="menu" style="left:${Math.min(e.clientX - r.left, r.width - 150)}px;top:${Math.min(e.clientY - r.top, r.height - 96)}px"><div>メニューが出た！</div><div>コピー</div><div>貼り付け</div></div>`);
              ok();
            }, { signal });
          },
        },
        {
          id: 't4', title: '指を広げて拡大',
          lead: '小さすぎて読めない文字があります。枠の上に2本指をのせて、指を広げて拡大しよう。（つまむと縮小）',
          gesture: [2, 'pinch'],
          tip: 'スマホと同じ動きです。写真や地図、PDFの細かい文字を見るときに使えます。',
          setup(area, ok, signal) {
            area.innerHTML = `<div class="zoombox" aria-label="拡大の練習"><span>合言葉は「いろはにほへと」</span></div>`;
            const box = $('.zoombox', area), sp = $('span', box);
            let scale = .14, start = scale;
            const apply = () => { scale = Math.min(1.3, Math.max(.1, scale)); sp.style.transform = `scale(${scale})`; if (scale >= .95) ok(); };
            box.addEventListener('wheel', e => {
              if (!e.ctrlKey) return; // ピンチは Ctrl つきのホイールとして届く
              e.preventDefault(); scale *= Math.exp(-e.deltaY * .012); apply();
            }, { signal, passive: false });
            // Safari はピンチを専用のイベントで知らせる
            box.addEventListener('gesturestart', e => { e.preventDefault(); start = scale; }, { signal });
            box.addEventListener('gesturechange', e => { e.preventDefault(); scale = start * e.scale; apply(); }, { signal });
          },
        },
        {
          id: 't5', title: 'つかんで運ぶ（ドラッグ）',
          lead: {
            win: '丸にカーソルをのせて、トラックパッドを押しこんだまま指をすべらせ、右の枠の上で離そう。（すばやく2回タップして、2回目を離さずにすべらせてもOK）',
            mac: '丸にカーソルをのせて、トラックパッドを押しこんだまま指をすべらせ、右の枠の上で離そう。（親指で押しこんで、人さし指ですべらせるとラク）',
          },
          gesture: [1, 'drag'],
          tip: 'ファイルをフォルダに入れる、ウィンドウを動かす、メールに資料を添付する。ぜんぶこの動きです。',
          setup(area, ok, signal) {
            area.innerHTML = `<div class="dragbox"><div class="drag-item" tabindex="0">荷物</div><div class="drop">ここに運ぶ</div></div>`;
            const it = $('.drag-item', area), zone = $('.drop', area);
            let on = false, sx = 0, sy = 0;
            it.addEventListener('pointerdown', e => { on = true; sx = e.clientX; sy = e.clientY; it.setPointerCapture(e.pointerId); it.classList.add('grab'); }, { signal });
            it.addEventListener('pointermove', e => { if (on) it.style.transform = `translate(${e.clientX - sx}px,${e.clientY - sy}px)`; }, { signal });
            const end = () => {
              if (!on) return;
              on = false; it.classList.remove('grab');
              const a = it.getBoundingClientRect(), z = zone.getBoundingClientRect();
              const cx = a.left + a.width / 2, cy = a.top + a.height / 2;
              it.style.transform = '';
              if (cx > z.left && cx < z.right && cy > z.top && cy < z.bottom) { zone.textContent = ''; zone.classList.add('got'); zone.append(it); ok(); }
            };
            it.addEventListener('pointerup', end, { signal });
            it.addEventListener('pointercancel', end, { signal });
          },
        },
      ],
    },
    {
      id: 'desk', name: 'デスクトップ道場', desc: '机を増やすように、作業用の画面を増やして切り替えるわざ。',
      missions: [
        {
          id: 'd1', title: '開いているウィンドウを一覧する', manual: true,
          lead: {
            win: () => `3本指を上にすべらせると、開いているウィンドウがずらっと並びます。（${K('WIN', 'Tab')} でも同じ）　戻るときは ${K('Esc')}。`,
            mac: () => `3本指（設定によっては4本指）を上にすべらせると、開いているウィンドウがずらっと並びます。（${K('CTRL', '↑')} でも同じ）　戻るときは指を下にすべらせる。`,
          },
          gesture: [3, 'up'],
          keys: { win: [['WIN', 'Tab']], mac: [['CTRL', '↑']] },
          tip: '「あのウィンドウどこいった？」となったら、まずこれ。見つけたらクリックで前に出せます。',
          setup(area) { area.innerHTML = `<div class="desks wins" role="img" aria-label="ウィンドウが並んだ様子"><div>ブラウザ</div><div>メール</div><div>資料</div><div>メモ</div></div>`; },
        },
        {
          id: 'd2', title: '仮想デスクトップを追加する', manual: true,
          lead: {
            win: () => `${K('WIN', 'CTRL', 'D')} を押すと、新しいデスクトップができて、そこへ移動します。画面がからっぽになってもあわてずに。${K('WIN', 'CTRL', '←')} でここへ戻ってこられます。`,
            mac: '3本指を上にすべらせてウィンドウ一覧を出し、画面の右上に出る「＋」をクリック。新しいデスクトップが増えます。',
          },
          gesture: { mac: [3, 'up'] },
          keys: { win: [['WIN', 'CTRL', 'D']] },
          tip: '机をもう1つ用意するイメージです。「商談で見せる用」と「自分の作業用」を分けておくと、見せたくないものが映りません。',
          setup(area) { area.innerHTML = `<div class="desks add c2" role="img" aria-label="デスクトップが1つ増える様子"><div class="now">デスクトップ1</div><div class="new">デスクトップ2</div><div class="plus">＋</div></div>`; },
        },
        {
          id: 'd3', title: 'デスクトップを切り替える', manual: true,
          lead: {
            win: () => `4本指を左右にすべらせると、となりのデスクトップに移ります。（${K('WIN', 'CTRL', '→')} / ${K('WIN', 'CTRL', '←')} でも同じ）　行って、戻ってこよう。`,
            mac: () => `3本指（設定によっては4本指）を左右にすべらせると、となりのデスクトップに移ります。（${K('CTRL', '→')} / ${K('CTRL', '←')} でも同じ）　行って、戻ってこよう。`,
          },
          gesture: { win: [4, 'side'], mac: [3, 'side'] },
          keys: { win: [['WIN', 'CTRL', '→']], mac: [['CTRL', '→']] },
          tip: '画面共有中でも、指をすべらせるだけで「見せる用」と「作業用」を行き来できます。',
          setup(area) { area.innerHTML = `<div class="desks switch" role="img" aria-label="デスクトップを行き来する様子"><div>デスクトップ1</div><div>デスクトップ2</div></div>`; },
        },
        {
          id: 'd4', title: 'アプリをサッと切り替える', manual: true,
          lead: () => `${K(os === 'mac' ? 'MOD' : 'ALT')} を押したまま ${K('Tab')} をポンと押すと、1つ前に使っていたアプリに切り替わります。行って、同じ操作で戻ってこよう。（戻ってきたら自動で合格になります）`,
          keys: { win: [['ALT', 'Tab']], mac: [['MOD', 'Tab']] },
          tip: () => `${K(os === 'mac' ? 'MOD' : 'ALT')} を押したまま ${K('Tab')} を何回か押すと、3つ目、4つ目のアプリも選べます。`,
          setup(area, ok, signal) { awayAndBack(ok, signal); },
        },
        {
          id: 'd5', title: '使い終わったデスクトップを閉じる', manual: true,
          lead: {
            win: () => `増やしたデスクトップに移ってから ${K('WIN', 'CTRL', 'F4')}。いまいるデスクトップが閉じます。開いていたウィンドウは、となりに引っ越すだけで消えません。`,
            mac: '3本指を上にすべらせてウィンドウ一覧を出し、画面の上に並んだデスクトップにカーソルをのせて、左上の「×」をクリック。開いていたウィンドウは、となりに引っ越すだけで消えません。',
          },
          gesture: { mac: [3, 'up'] },
          keys: { win: [['WIN', 'CTRL', 'F4']] },
          tip: '増やしすぎて迷子になったら、いらない分は閉じてしまって大丈夫です。',
          setup(area) { area.innerHTML = `<div class="desks close c2" role="img" aria-label="デスクトップが1つ減る様子"><div class="now">デスクトップ1</div><div class="new">デスクトップ2</div></div>`; },
        },
      ],
    },
    {
      id: 'show', name: 'プレゼン道場', desc: '画面共有や打ち合わせで「見せる」ときに効く、拡大や切り替えのわざ。',
      missions: [
        {
          id: 'p1', title: '画面を大きくする',
          lead: () => `${K('MOD')} を押したまま ${K('＋')} を押すと、ページ全体が大きくなります。押すたびにもう一段大きく。`,
          keys: [['MOD', '＋']],
          tip: '相手は小さい画面で見ているかもしれません。共有を始めたら、まず一段大きくするのがおすすめです。',
          setup(area, ok, signal) {
            area.innerHTML = `<div class="sheet">お見積り金額：1,280,000円（税込）／納期：ご発注から3週間</div>`;
            document.addEventListener('keydown', e => { if (isMod(e) && (['+', '=', ';'].includes(e.key) || e.code === 'NumpadAdd')) ok(); }, { signal });
            onZoom(1, ok, signal);
          },
        },
        {
          id: 'p2', title: '画面を小さくする',
          lead: () => `こんどは ${K('MOD')} を押したまま ${K('ー')}（マイナス）。一段ずつ小さくなります。`,
          keys: [['MOD', 'ー']],
          tip: '表の全体を見せたいときは、逆に小さくすると1画面におさまります。',
          setup(area, ok, signal) {
            area.innerHTML = `<div class="sheet">お見積り金額：1,280,000円（税込）／納期：ご発注から3週間</div>`;
            document.addEventListener('keydown', e => { if (isMod(e) && (e.key === '-' || e.code === 'Minus' || e.code === 'NumpadSubtract')) ok(); }, { signal });
            onZoom(-1, ok, signal);
          },
        },
        {
          id: 'p3', title: '元の大きさに戻す',
          lead: () => `大きさがわからなくなったら ${K('MOD')} を押したまま ${K('0')}（数字のゼロ）。一発で100%に戻ります。`,
          keys: [['MOD', '0']],
          tip: '「＋で大きく、ーで小さく、0で元どおり」の3つをセットで覚えておけば安心です。',
          setup(area, ok, signal) {
            document.addEventListener('keydown', e => { if (isMod(e) && (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0')) ok(); }, { signal });
          },
        },
        {
          id: 'p4', title: '見せたいところだけ拡大する', manual: true,
          lead: {
            win: () => `${K('WIN', '＋')} で「拡大鏡」が出て、カーソルのまわりが大きくなります。カーソルを動かすと拡大する場所も動きます。終わるときは ${K('WIN', 'Esc')}。`,
            mac: () => `${K('ALT', 'MOD', '8')} でカーソルのまわりが大きくなります。もう一度押すと元に戻ります。<br><span class="cap">はじめての人は先に設定を：システム設定 → アクセシビリティ → ズーム機能 →「キーボードショートカットを使ってズーム」をオン</span>`,
          },
          keys: { win: [['WIN', '＋']], mac: [['ALT', 'MOD', '8']] },
          tip: 'ブラウザ以外（Excel、PDF、デスクトップ）でも使えるのが強みです。「この数字です」と1か所を見せたいときに。',
          setup(area) { area.innerHTML = `<div class="sheet" style="font-size:.7rem">契約書 第7条 2項：本契約の有効期間は、契約締結日から1年間とする。←この小さい文字を拡大して読んでみよう</div>`; },
        },
        {
          id: 'p5', title: 'ダブルクリックで言葉を指す',
          lead: '「ここです」と伝えたい言葉を、すばやく2回クリック（タップ）すると、その言葉に色がつきます。下の文の「納期」をダブルクリックしよう。',
          tip: 'カーソルをぐるぐる回すより、色がつくほうが相手にはずっと伝わります。',
          setup(area, ok, signal) {
            area.innerHTML = `<div class="sheet">今回のご提案では、<span class="target">納期</span>を従来の半分に短縮できます。</div>`;
            $('.target', area).addEventListener('dblclick', () => ok(), { signal });
          },
        },
        {
          id: 'p6', title: 'トリプルクリックで段落を指す',
          lead: 'すばやく3回クリックすると、段落がまるごと選ばれます。まん中の段落（しるし付き）をトリプルクリックしよう。',
          tip: '「いま読んでいるのはここです」と示すのにぴったり。そのままコピーもできます。',
          setup(area, ok, signal) {
            area.innerHTML = `<div class="sheet"><p>1. 初期費用は0円です。</p><p><span class="target">2. 月額費用は、ご利用人数に応じて変わります。</span></p><p>3. 最短で翌月からご利用いただけます。</p></div>`;
            area.querySelectorAll('p')[1].addEventListener('click', e => { if (e.detail >= 3) ok(); }, { signal });
          },
        },
        {
          id: 'p7', title: 'ページの中から言葉を探す',
          lead: () => `${K('MOD', 'F')} を押すと、検索の窓が出ます。そこに言葉を打つと、ページの中の同じ言葉に色がつきます。閉じるときは ${K('Esc')}。`,
          keys: [['MOD', 'F']],
          tip: 'F は Find（さがす）の F。「あの話、どこに書いてあったっけ」を目で探さなくて済みます。',
          setup(area, ok, signal) {
            area.innerHTML = `<div class="sheet">検索の窓が出たら「保証」と打ってみよう。　…製品の保証期間は、お買い上げから3年間です。</div>`;
            document.addEventListener('keydown', e => { if (isMod(e) && e.key.toLowerCase() === 'f') ok(); }, { signal });
          },
        },
        {
          id: 'p8', title: '全画面にして余計なものを隠す', manual: true,
          lead: {
            win: () => `${K('F11')} を押すと、タブやアドレスバーが消えて全画面になります。もう一度 ${K('F11')} で元どおり。（効かないときは ${K('Fn')} を押しながら ${K('F11')}）`,
            mac: () => `${K('CTRL', 'MOD', 'F')} を押すと全画面になります。もう一度押すと元どおり。`,
          },
          keys: { win: [['F11']], mac: [['CTRL', 'MOD', 'F']] },
          tip: 'ほかのタブの名前やブックマークが相手に見えなくなり、資料も広く映せます。',
          setup(area, ok, signal) {
            document.addEventListener('keydown', e => { if (e.key === 'F11') setTimeout(ok, 400); }, { signal });
            addEventListener('resize', () => { if (innerHeight >= screen.height - 1) ok(); }, { signal });
          },
        },
        {
          id: 'p9', title: 'タブを行き来する', manual: true,
          lead: () => `${K('CTRL', 'Tab')} で右どなりのタブへ、${K('CTRL', 'SHIFT', 'Tab')} で左どなりへ移ります。行って、戻ってこよう。（タブが1つだけなら ${K('MOD', 'T')} で新しいタブを開いてから）`,
          keys: [['CTRL', 'Tab']],
          tip: '共有中に小さいタブをねらってクリックしなくて済みます。見せる資料を順番にタブで並べておくとスムーズです。',
          setup(area, ok, signal) { awayAndBack(ok, signal); },
        },
        {
          id: 'p10', title: 'まちがえて閉じたタブを戻す', manual: true,
          lead: () => `ためしに ${K('MOD', 'T')} で新しいタブを開き、${K('MOD', 'W')} で閉じてから、${K('MOD', 'SHIFT', 'T')}。閉じたタブがよみがえります。（このページを閉じてしまっても、同じ操作で戻せます）`,
          keys: [['MOD', 'SHIFT', 'T']],
          tip: '商談中に資料のタブをうっかり閉じても、これを知っていればあわてずに済みます。',
        },
      ],
    },
  ];
  const svg = body => `<svg viewBox="0 0 48 48" aria-hidden="true">${body}</svg>`;
  const ICONS = [
    // 重なった2枚の紙
    svg('<rect x="7" y="5" width="23" height="29" rx="4" fill="#fff"/><rect x="18" y="14" width="23" height="29" rx="4" class="t"/><path d="M24 23h11M24 29h11M24 35h6"/>'),
    // トラックパッドと2本の指
    svg('<rect x="5" y="9" width="38" height="30" rx="6" fill="#fff"/><circle cx="19" cy="25" r="4.5" class="r"/><circle cx="30" cy="25" r="4.5" class="r"/><path d="M20 16l4.5-3.5L29 16M20 34l4.5 3.5L29 34"/>'),
    // 並んだ2つの画面
    svg('<rect x="4" y="9" width="27" height="19" rx="3" class="t"/><rect x="17" y="20" width="27" height="19" rx="3" fill="#fff"/><path d="M26 29.5h9M30.5 25v9"/>'),
    // 画面と虫めがね
    svg('<rect x="4" y="7" width="40" height="26" rx="4" fill="#fff"/><path d="M24 33v7M15 41h18M10 14h9M10 20h6"/><circle cx="28" cy="19" r="7" class="t"/><path d="M33 24l6 6" stroke-width="4"/>'),
  ];
  const mark = (i, big) => `<span class="mark${big ? ' big' : ''}">${ICONS[i]}</span>`;
  const NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  const countDone = d => d.missions.filter(m => store.done[m.id]).length;

  /* ---------- 画面 ---------- */
  function reset() { if (ctl) ctl.abort(); ctl = new AbortController(); solved = false; scrollTo(0, 0); }

  function topbar() {
    return `<header class="topbar">
      <button class="logo" data-go="home" aria-label="PC道場 道場一覧へ"><img src="./icon.svg" alt="">PC道場</button>
      <div class="seg" role="group" aria-label="お使いのパソコン">
        <button data-os="win" aria-pressed="${os === 'win'}">Windows</button><button data-os="mac" aria-pressed="${os === 'mac'}">Mac</button>
      </div>
      <button class="btn small" data-sound aria-pressed="${sound}">音：${sound ? 'あり' : 'なし'}</button>
    </header>`;
  }

  // スタート画面と道場一覧で同じ説明を出す
  const ABOUT = [
    'パソコンがちょっと苦手な人のための練習場',
    '仕事を効率よく進めるためのショートカットとPCの基本操作を、手を動かしてサクサク覚えよう！',
  ];

  let view = { name: 'start' };
  function render() {
    if (view.name === 'start') showStart();
    else if (view.name === 'home') showHome();
    else if (view.name === 'clear') showClear(view.di);
    else showMission(view.di, view.mi);
  }

  function showStart() {
    reset(); view = { name: 'start' };
    const touchOnly = matchMedia('(hover: none) and (pointer: coarse)').matches;
    app.innerHTML = `<section class="card start">
      <img src="./icon.svg" alt="">
      <h1>PC道場</h1>
      <p class="sub"><b>${ABOUT[0]}</b><br>${ABOUT[1]}</p>
      <div class="row"><span class="label">あなたのパソコン</span>
        <div class="seg" role="group" aria-label="お使いのパソコン">
          <button data-os="win" aria-pressed="${os === 'win'}">Windows</button><button data-os="mac" aria-pressed="${os === 'mac'}">Mac</button>
        </div>
      </div>
      <div class="row">
        <button class="btn primary" data-start="1">音ありではじめる</button>
        <button class="btn" data-start="0">音なしではじめる</button>
      </div>
      <p class="note">音は楽しく学ぶための演出です。お好みでどうぞ。</p>
      ${touchOnly ? '<p class="note">このサイトはノートPC（キーボードとトラックパッド）向けです。PCで開いてね。</p>' : ''}
    </section>`;
  }

  function showHome() {
    reset(); view = { name: 'home' };
    app.innerHTML = `${topbar()}
      <div class="intro"><h1>${ABOUT[0]}</h1><p>${ABOUT[1]}</p></div>
      <div class="dojos">${DOJOS.map((d, i) => {
        const n = countDone(d), all = d.missions.length;
        return `<button class="dojo c${i}" data-dojo="${i}">
          ${n === all ? '<span class="seal">免許皆伝</span>' : ''}
          ${mark(i)}
          <h2>${d.name}</h2><p>${d.desc}</p>
          <span class="meter"><span class="bar"><i style="width:${Math.round(n / all * 100)}%"></i></span>${n} / ${all}</span>
        </button>`;
      }).join('')}</div>
      <footer class="foot"><button class="link" data-reset>記録をリセット</button><p>made with <span class="heart">♥</span> by <a href="/">naoqoo2</a></p></footer>`;
  }

  function showMission(di, mi) {
    reset(); view = { name: 'mission', di, mi };
    const d = DOJOS[di], m = d.missions[mi];
    const keys = pick(m.keys), g = pick(m.gesture);
    const how = [g ? pad(g[0], g[1]) : '', keys ? keys.map(combo).join('<span class="or">→</span>') : ''].filter(Boolean);
    // 指とキーの両方があるときは「どちらでも」、キーが複数あるときは順番を表す
    const howHtml = g && keys ? `${how[0]}<span class="or">または</span>${how[1]}` : how.join('');
    app.innerHTML = `${topbar()}
      <nav class="m-nav c${di}" aria-label="${d.name}">
        <span class="name">${d.name}</span>
        <div class="dots">${d.missions.map((x, i) => `<button data-mi="${i}" class="${store.done[x.id] ? 'done' : ''}" ${i === mi ? 'aria-current="true"' : ''} aria-label="其の${NUM[i]} ${x.title}${store.done[x.id] ? '（クリア済み）' : ''}">${i + 1}</button>`).join('')}</div>
      </nav>
      <section class="card mission c${di}">
        <div class="m-head"><span class="m-no">其の${NUM[mi]}</span><h2>${m.title}</h2></div>
        <p class="lead">${val(m.lead)}</p>
        ${howHtml ? `<div class="how">${howHtml}</div>` : ''}
        <div class="area"></div>
        ${m.manual ? `<div class="manual" id="manual"><button class="btn yellow" data-ok>できた！</button><span class="cap">この操作はサイトから見えないので、できたら自分で押してね</span></div>` : ''}
        <div class="result" id="result" hidden aria-live="polite">
          <span class="seal stamp">お見事！</span>
          <p class="tip"><b>ひとことメモ</b>${val(m.tip)}</p>
          <button class="btn primary" data-next>${mi + 1 < d.missions.length ? '次へ' : 'おわり'}</button>
        </div>
      </section>
      <div class="exit"><button class="link" data-go="home">道場を出る</button></div>`;
    if (m.setup) m.setup($('.area', app), win, ctl.signal);
  }

  function win() {
    if (solved || view.name !== 'mission') return;
    solved = true;
    const d = DOJOS[view.di], m = d.missions[view.mi];
    store.done[m.id] = true; save();
    const man = $('#manual'); if (man) man.hidden = true;
    $('#result').hidden = false;
    const dot = $(`.dots [data-mi="${view.mi}"]`); if (dot) dot.classList.add('done');
    sfx('ok'); confetti(26);
    $('#result').scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
  }

  function next() {
    const { di, mi } = view, d = DOJOS[di];
    if (mi + 1 < d.missions.length) showMission(di, mi + 1);
    else if (countDone(d) === d.missions.length) showClear(di);
    else showHome();
  }

  function showClear(di) {
    reset(); view = { name: 'clear', di };
    const d = DOJOS[di], nextDojo = DOJOS.findIndex(x => countDone(x) < x.missions.length);
    const t = new Date();
    app.innerHTML = `${topbar()}<section class="clear c${di}">
      <div class="cert" role="img" aria-label="${d.name} 免許皆伝の賞状">
        <div class="cert-in">
          <p class="cert-title">免許皆伝</p>
          ${mark(di, true)}
          <h2>${d.name}</h2>
          <p class="cert-body">あなたは本道場の技 全${d.missions.length}本を<br>みごとに修めました。<br>よってここに免許皆伝を授けます。</p>
          <div class="cert-foot"><span>${t.getFullYear()}年${t.getMonth() + 1}月${t.getDate()}日</span><span class="cert-sign">PC道場 師範<img src="./icon.svg" alt=""><span class="hanko">師範<br>之印</span></span></div>
        </div>
        <svg class="rosette" viewBox="0 0 60 84" aria-hidden="true"><path d="M17 44l-7 36 13-8 6 10 4-36zM43 44l7 36-13-8-6 10-4-36z" fill="#f0503c"/><path d="M30 3l6 5 8-1 3 7 7 4-2 8 4 7-6 5-1 8-8 1-5 6-6-4-6 4-5-6-8-1-1-8-6-5 4-7-2-8 7-4 3-7 8 1z" fill="#ffcf3f"/><circle cx="30" cy="29" r="13" fill="#fff9ea"/><path d="M24 29l4.5 4.5L37 25" fill="none" stroke-width="3.5"/></svg>
      </div>
      <p class="clear-msg">${nextDojo < 0 ? '4つの道場をすべて制覇しました。あとは実戦で使うだけ！' : 'おめでとう！ この調子で、ほかの道場ものぞいてみよう。'}</p>
      <div class="row">
        ${nextDojo < 0 ? '' : `<button class="btn primary" data-dojo="${nextDojo}">${DOJOS[nextDojo].name}へ</button>`}
        <button class="btn" data-go="home">道場一覧へ</button>
      </div>
    </section>`;
    sfx('clear'); confetti(60);
  }

  /** 道場に入るときの、のれんが開く演出 */
  function enter(di) {
    const d = DOJOS[di], el = document.createElement('div');
    el.className = `enter c${di}`;
    el.innerHTML = `<i class="noren l"></i><i class="noren r"></i><div class="enter-in">${mark(di, true)}<p class="shout">たのもー！</p><h2>${d.name}</h2><p>全${d.missions.length}本</p></div>`;
    document.body.append(el);
    const close = () => el.remove();
    el.addEventListener('click', close);
    setTimeout(close, reduced ? 700 : 1700);
    sfx('enter'); shout();
  }

  function confetti(n) {
    if (reduced) return;
    const box = document.createElement('div');
    box.className = 'confetti';
    const colors = ['#f0503c', '#ffcf3f', '#62d2a2', '#8fd0ff', '#fff'];
    for (let i = 0; i < n; i++) {
      const p = document.createElement('i'), a = Math.random() * Math.PI * 2, r = 120 + Math.random() * 260;
      p.style.background = colors[i % colors.length];
      p.style.setProperty('--dx', `${Math.cos(a) * r}px`);
      p.style.setProperty('--dy', `${Math.sin(a) * r * .8 + 120}px`);
      p.style.setProperty('--r', `${Math.random() * 720 - 360}deg`);
      box.append(p);
    }
    document.body.append(box);
    setTimeout(() => box.remove(), 1400);
  }

  /* ---------- ボタン ---------- */
  app.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const ds = b.dataset;
    if ('start' in ds) { sound = ds.start === '1'; if (sound) loadVoices(); sfx('ok'); showHome(); }
    else if (ds.os) { os = ds.os; store.os = os; save(); sfx('tap'); render(); }
    else if ('sound' in ds) { sound = !sound; if (sound) loadVoices(); sfx('tap'); b.setAttribute('aria-pressed', sound); b.textContent = `音：${sound ? 'あり' : 'なし'}`; }
    else if (ds.go === 'home') { sfx('tap'); showHome(); }
    else if (ds.dojo) { const d = DOJOS[+ds.dojo]; const i = d.missions.findIndex(m => !store.done[m.id]); showMission(+ds.dojo, Math.max(i, 0)); enter(+ds.dojo); }
    else if (ds.mi) { sfx('tap'); showMission(view.di, +ds.mi); }
    else if ('ok' in ds) win();
    else if ('next' in ds) { sfx('tap'); next(); }
    else if ('reset' in ds) { if (confirm('クリアの記録をすべて消します。よろしいですか？')) { store.done = {}; save(); showHome(); } }
  });

  showStart();
})();
