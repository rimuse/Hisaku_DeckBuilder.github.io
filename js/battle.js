/**
 * battle.js — バトルシミュレーションページ
 *   1. 奥義発動回数チェッカー
 * 依存: utils.js / deck.js（deck, calcDeckTotals）
 *       alt-search.js（openAltSearch … 代替候補検索）
 *       event-tokko.js（getBattleCalcContext, initEventTokko … イベント特効設定）
 */

/* ----------------------------------------------------------------
   定数
---------------------------------------------------------------- */
/** 鬼畜ゲージの初期値（発動後の値）に加算するレア度ごとの値 */
const KICHIKU_GAUGE_INIT = { SSR: 11, SR: 10, R: 9, N: 8 };
/** 奥義が発動する鬼畜ゲージの値 */
const KICHIKU_GAUGE_MAX = 100;
/** 1バトルでの奥義発動回数の上限 */
const OUGI_MAX_COUNT = 3;
/** チェック範囲として一度に扱える Lv の数 */
const OUGI_CHECK_MAX_LV_SPAN = 10000;

/* ----------------------------------------------------------------
   計算（純粋関数）
---------------------------------------------------------------- */

/** デッキの鬼畜ゲージ初期値（各カードのレア度の値の合計） */
function calcKichikuGaugeInit(slots) {
  return slots.reduce((s, slot) => s + (KICHIKU_GAUGE_INIT[slot.card.rarity] || 0), 0);
}

/**
 * 指定 Lv の被ダメージ。
 * 被ダメージ = Lv1 の被ダメージ × √Lv（小数点以下切り捨て）
 * Lv1 の被ダメージは、入力された「baseLv で受ける被ダメージ」から逆算する。
 */
function calcDamageAtLv(baseDamage, baseLv, lv) {
  /* 浮動小数の誤差で 1 少なく切り捨てないよう、ごく小さい値を足す */
  return Math.floor(baseDamage * Math.sqrt(lv) / Math.sqrt(baseLv) + 1e-9);
}

/**
 * 総耐久 hp のデッキが damage を受け続けたときの奥義発動回数。
 * - 被弾ごとに ゲージ上昇量 = 切り捨て((被ダメージ / 被弾前の耐久) × 100 / 2)
 * - ゲージが 100 以上になると奥義発動し、ゲージは初期値に戻る
 * - 被弾で耐久が 0 以下になったらバトル終了（その被弾ではゲージは上がらない）
 */
function simulateOugiCount(hp, damage, gaugeInit) {
  if (damage <= 0 || hp <= 0) return 0;
  let cur = hp, gauge = gaugeInit, count = 0;
  while (true) {
    const before = cur;
    cur -= damage;
    if (cur <= 0) break;
    /* 50 × damage / before を整数演算で切り捨て（浮動小数の誤差を避ける） */
    gauge += Math.floor(50 * damage / before);
    if (gauge >= KICHIKU_GAUGE_MAX) {
      count++;
      if (count >= OUGI_MAX_COUNT) break;
      gauge = gaugeInit;
    }
  }
  return count;
}

/**
 * 総耐久を 1 ～ maxHp に減らしたとき、奥義回数が baseCount より増える総耐久の範囲。
 * 戻り値: [{ from, to, count }]（総耐久の高い順）
 *
 * 奥義回数は総耐久 h に対して区間ごとに一定になる。値が変わりうるのは
 *   - k 回目の被弾のゲージ上昇量が変わる h（h - k×D が 50D/g の切り捨てを跨ぐ）
 *   - 生き残れる被弾回数が変わる h（h が D の倍数を跨ぐ）
 * の直後だけなので、その位置だけを調べる。
 */
function findOugiIncreaseHpRanges(maxHp, damage, gaugeInit, baseCount) {
  if (maxHp < 1 || damage <= 0 || baseCount >= OUGI_MAX_COUNT) return [];

  const starts = new Set([1]);
  for (let k = 0; k * damage < maxHp; k++) {
    const offset = k * damage;
    if (k >= 1) starts.add(offset + 1);
    /* 生き残る被弾のゲージ上昇量は 0 ～ 49 */
    for (let g = 1; g < 50; g++) {
      const h = offset + Math.floor(50 * damage / g) + 1;
      if (h <= maxHp) starts.add(h);
    }
  }
  const sorted = [...starts].sort((a, b) => a - b);

  const ranges = [];
  sorted.forEach((from, i) => {
    const to    = i + 1 < sorted.length ? sorted[i + 1] - 1 : maxHp;
    const count = simulateOugiCount(from, damage, gaugeInit);
    if (count <= baseCount) return;
    const last = ranges[ranges.length - 1];
    if (last && last.count === count && last.to + 1 === from) last.to = to;
    else ranges.push({ from, to, count });
  });
  return ranges.reverse();
}

/**
 * 区間リスト（各要素 { from, to }）同士の共通部分。
 */
function intersectIntervals(a, b) {
  const out = [];
  a.forEach(x => b.forEach(y => {
    const from = Math.max(x.from, y.from), to = Math.min(x.to, y.to);
    if (from <= to) out.push({ from, to });
  }));
  return out.sort((p, q) => q.from - p.from);
}

/**
 * 奥義回数が c 回以上になる総耐久の区間リストを、c（baseCount+1 ～ 上限）ごとに作る。
 * 戻り値: Map<c, [{ from, to }]>（空の c は含めない）
 */
function hpIntervalsByMinCount(ranges, baseCount) {
  const map = new Map();
  for (let c = baseCount + 1; c <= OUGI_MAX_COUNT; c++) {
    const list = ranges.filter(r => r.count >= c).map(r => ({ from: r.from, to: r.to }));
    if (list.length) map.set(c, list);
  }
  return map;
}

/**
 * Lv 範囲の奥義発動回数を調べ、結果をまとめて返す。
 * 連続する Lv は、発動回数が同じで、かつ「奥義回数を増やせる総耐久」が
 * グループ内のすべての Lv で共通して存在する間はまとめる。
 * 戻り値: [{ lvFrom, lvTo, count, ranges }]
 *   ranges: [{ count, from, to }] … count 回以上にできる総耐久のうち、
 *           グループ内のすべての Lv で有効で、いまの総耐久に最も近い範囲
 */
function checkOugiCounts({ totalHp, gaugeInit, baseDamage, baseLv, lvFrom, lvTo }) {
  const groups = [];
  let cur = null;
  for (let lv = lvFrom; lv <= lvTo; lv++) {
    const damage    = calcDamageAtLv(baseDamage, baseLv, lv);
    const count     = simulateOugiCount(totalHp, damage, gaugeInit);
    const intervals = hpIntervalsByMinCount(
      findOugiIncreaseHpRanges(totalHp - 1, damage, gaugeInit, count), count);

    let merged = null;
    if (cur && cur.count === count &&
        [...cur.intervals.keys()].join() === [...intervals.keys()].join()) {
      merged = new Map();
      for (const [c, list] of cur.intervals) {
        const common = intersectIntervals(list, intervals.get(c));
        if (!common.length) { merged = null; break; }
        merged.set(c, common);
      }
    }
    if (merged) {
      cur.lvTo = lv;
      cur.intervals = merged;
    } else {
      cur = { lvFrom: lv, lvTo: lv, count, intervals };
      groups.push(cur);
    }
  }
  return groups.map(g => ({
    lvFrom: g.lvFrom,
    lvTo:   g.lvTo,
    count:  g.count,
    ranges: [...g.intervals].map(([c, list]) => ({ count: c, from: list[0].from, to: list[0].to })),
  }));
}

/* ----------------------------------------------------------------
   画面
---------------------------------------------------------------- */
function _battleDeckInfo() {
  const slots = deck.filter(Boolean);
  if (!slots.length) return null;
  const ctx    = getBattleCalcContext();
  const totals = calcDeckTotals(slots, ctx);
  return {
    slots,
    ctx,
    totalHp:   Math.floor(totals.totalHp),
    tokkoHp:   totals.corrTokkoHp,
    newTokkoHp: totals.newCardTokkoHp,
    gaugeInit: calcKichikuGaugeInit(slots),
  };
}

function initBattlePage() {
  initEventTokko();
  const el   = document.getElementById('battleDeckSummary');
  const info = _battleDeckInfo();
  if (!info) {
    el.innerHTML = '<span class="battle-error">デッキシミュレーションでカードを選択してください</span>';
    return;
  }
  el.innerHTML = `
    <span><span class="label">カード枚数</span><span class="value">${info.slots.length}枚</span></span>
    <span><span class="label">最終総耐久力</span><span class="value">${fmt(info.totalHp)}</span>${_tokkoBreakdown(info)}</span>
    <span><span class="label">鬼畜ゲージ初期値</span><span class="value">${info.gaugeInit}</span></span>`;
}

function _tokkoBreakdown(info) {
  const parts = [];
  if (info.tokkoHp > 0)    parts.push(`特効 +${fmt(info.tokkoHp)}`);
  if (info.newTokkoHp > 0) parts.push(`新特効 +${fmt(info.newTokkoHp)}`);
  const mode = info.ctx.eventTokko ? `イベント特効設定${info.ctx.eventTokkoName ? `「${esc(info.ctx.eventTokkoName)}」` : ''}` : 'デッキシミュレーションの特効設定';
  return `<span class="sub">（${parts.length ? 'うち ' + parts.join(' / ') + '、' : '特効なし、'}${mode}）</span>`;
}

function _lvLabel(row) {
  return row.lvFrom === row.lvTo ? `Lv${row.lvFrom}` : `Lv${row.lvFrom} ～ ${row.lvTo}`;
}

function _hpRangeCell(row, rowIndex) {
  if (row.count >= OUGI_MAX_COUNT) return '<span class="muted">—（上限回数）</span>';
  if (!row.ranges.length) return '<span class="muted">—</span>';
  return row.ranges.map((r, rangeIndex) =>
    `<span class="hp-range">${fmt(r.from)} ～ ${fmt(r.to)}（${r.count}回${r.count < OUGI_MAX_COUNT ? '以上' : ''}）
      <button type="button" class="btn btn-secondary btn-sm alt-search-btn" data-row="${rowIndex}" data-range="${rangeIndex}">代替候補検索</button>
    </span>`
  ).join('');
}

/** 直近のチェック結果（代替候補検索で使う） */
let _lastOugiCheck = null;

function runOugiCountCheck() {
  const resultEl = document.getElementById('ougiCountResult');
  const info     = _battleDeckInfo();
  initBattlePage();
  if (!info) { resultEl.innerHTML = ''; return; }

  const baseDamage = Math.floor(num(document.getElementById('ougiCountDamage').value));
  const baseLv     = Math.floor(num(document.getElementById('ougiCountLv').value));
  const lvFrom     = Math.floor(num(document.getElementById('ougiCountFrom').value));
  const lvTo       = Math.floor(num(document.getElementById('ougiCountTo').value));

  const error = msg => { resultEl.innerHTML = `<div class="battle-error">${msg}</div>`; };
  if (baseDamage < 1) return error('被ダメージは1以上を入力してください');
  if (baseLv < 1)     return error('Lvは1以上を入力してください');
  if (lvFrom < 1 || lvTo < lvFrom) return error('チェック範囲は「開始Lv ≦ 終了Lv」となるよう1以上で入力してください');
  if (lvTo - lvFrom + 1 > OUGI_CHECK_MAX_LV_SPAN)
    return error(`チェック範囲は${fmt(OUGI_CHECK_MAX_LV_SPAN)}Lv以内で入力してください`);
  if (info.totalHp < 1) return error('デッキの最終総耐久力が0です');

  const rows = checkOugiCounts({ totalHp: info.totalHp, gaugeInit: info.gaugeInit, baseDamage, baseLv, lvFrom, lvTo });
  _lastOugiCheck = { rows, baseDamage, baseLv, totalHp: info.totalHp, gaugeInit: info.gaugeInit };

  resultEl.innerHTML = `
    <div class="battle-result-meta">
      最終総耐久力 ${fmt(info.totalHp)} / 鬼畜ゲージ初期値 ${info.gaugeInit} /
      Lv${baseLv} の被ダメージ ${fmt(baseDamage)}（Lv${lvFrom} で ${fmt(calcDamageAtLv(baseDamage, baseLv, lvFrom))}、Lv${lvTo} で ${fmt(calcDamageAtLv(baseDamage, baseLv, lvTo))}）
    </div>
    <div class="csv-table-wrap">
      <table class="csv-table ougi-count-table">
        <thead><tr><th>Lv</th><th>奥義発動回数</th><th>奥義回数を増やせる総耐久</th></tr></thead>
        <tbody>${rows.map((r, i) => `
          <tr>
            <td>${_lvLabel(r)}</td>
            <td class="num">${r.count}回</td>
            <td>${_hpRangeCell(r, i)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

document.getElementById('ougiCountForm').addEventListener('submit', e => {
  e.preventDefault();
  runOugiCountCheck();
});

/* 代替候補検索ボタン */
document.getElementById('ougiCountResult').addEventListener('click', e => {
  const btn = e.target.closest('.alt-search-btn');
  if (!btn || !_lastOugiCheck) return;

  /* チェック後にデッキや設定が変わっていたら、結果が古いのでやり直してもらう */
  const info = _battleDeckInfo();
  if (!info || info.totalHp !== _lastOugiCheck.totalHp || info.gaugeInit !== _lastOugiCheck.gaugeInit) {
    alert('チェック後にデッキが変更されています。もう一度「チェック」を押してください。');
    return;
  }

  const row   = _lastOugiCheck.rows[+btn.dataset.row];
  const range = row && row.ranges[+btn.dataset.range];
  if (!range) return;
  openAltSearch(info.ctx, {
    hpFrom:     range.from,
    hpTo:       range.to,
    count:      range.count,
    lvFrom:     row.lvFrom,
    lvTo:       row.lvTo,
    baseDamage: _lastOugiCheck.baseDamage,
    baseLv:     _lastOugiCheck.baseLv,
    gaugeInit:  _lastOugiCheck.gaugeInit,
  });
});
