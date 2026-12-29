/**
 * alt-search.js — 代替候補検索（バトルシミュレーション / 奥義発動回数チェッカーから呼び出す）
 *
 * 現在のデッキのカードを交換して、目標の総耐久の範囲に入る組み合わせ
 * （デッキから外すカード、デッキに入れるカード）を探す。
 *
 * 依存: utils.js / storage.js / ownership.js / modal.js
 *       deck.js   （getDeckCalcContext, calcDeckTotals）
 *       battle.js （calcKichikuGaugeInit, simulateOugiCount, calcDamageAtLv）
 *       event-tokko.js（eventTokkoBadge … 特効カードの表示）
 *
 * 呼び出し口: openAltSearch(ctx, target)
 *   ctx: デッキの計算 context（バトルシミュレーションの特効の計算方法を含む）
 */

/* ----------------------------------------------------------------
   設定
---------------------------------------------------------------- */
/** デッキに入れる候補にするレア度 */
const ALT_SEARCH_RARITIES = ['SSR'];
/** 一度に交換するカードの枚数（いまは 1 枚のみ対応） */
const ALT_SEARCH_MAX_SWAPS = 1;
/** 限界突破Lv の上限 */
const ALT_SEARCH_LB_MAX = 200;
/** 画面に表示する候補の上限 */
const ALT_SEARCH_DISPLAY_LIMIT = 100;

/** 入れるカードの Lv 調整の段階（この順に探し、見つかった段階で止める） */
const ALT_SEARCH_STAGES = [
  { id: 'none',  label: '限界突破Lv0・特技Lv最大' },
  { id: 'skill', label: '特技Lvを下げて調整' },
  { id: 'lb',    label: '限界突破Lvを上げて調整' },
];

/* ----------------------------------------------------------------
   検索（画面に依存しない部分）
---------------------------------------------------------------- */
const AltSearch = (() => {

  /** カードの特技Lv の最大値 */
  function maxSkillLvOf(card, ctx) {
    const skill = card.skillId ? ctx.skillById[card.skillId] : null;
    return skill && skill.maxSkillLv ? Math.max(1, num(skill.maxSkillLv)) : 1;
  }

  /**
   * 交換後のデッキを評価する。
   * replacements: [{ slotIndex, card, lbLv, skillLv }]
   */
  function evaluate(baseDeck, replacements, ctx) {
    const slots = [];
    baseDeck.forEach((slot, i) => {
      const r = replacements.find(x => x.slotIndex === i);
      if (r) slots.push({ card: r.card, lbLv: r.lbLv, skillLv: r.skillLv, isTokkoTarget: false, isNewCardTokko: false });
      else if (slot) slots.push(slot);
    });
    return {
      totalHp:   Math.floor(calcDeckTotals(slots, ctx).totalHp),
      gaugeInit: calcKichikuGaugeInit(slots),
    };
  }

  /**
   * 目標を満たすか。
   * 総耐久が目標の範囲内で、かつ鬼畜ゲージ初期値が変わる場合は、
   * 範囲の全ての Lv で奥義回数が目標回数以上になることも確かめる。
   */
  function meetsTarget(result, target) {
    if (result.totalHp < target.hpFrom || result.totalHp > target.hpTo) return false;
    if (result.gaugeInit === target.gaugeInit) return true;
    for (let lv = target.lvFrom; lv <= target.lvTo; lv++) {
      const damage = calcDamageAtLv(target.baseDamage, target.baseLv, lv);
      if (simulateOugiCount(result.totalHp, damage, result.gaugeInit) < target.count) return false;
    }
    return true;
  }

  /**
   * 1 枚交換で、ある段階（stage）の条件で目標を満たす候補を探す。
   * 調整なし（none）の評価結果は cache に残し、後の段階の絞り込みに使う。
   */
  function findSingleSwaps(baseDeck, slotIndices, cards, stageId, target, ctx, cache) {
    const found = [];
    slotIndices.forEach(slotIndex => {
      cards.forEach(card => {
        const maxSkillLv = maxSkillLvOf(card, ctx);
        const key = slotIndex + ':' + card.id;
        const evalAt = (lbLv, skillLv) => evaluate(baseDeck, [{ slotIndex, card, lbLv, skillLv }], ctx);

        let base = cache.get(key);
        if (!base) { base = evalAt(0, maxSkillLv); cache.set(key, base); }

        const push = (lbLv, skillLv, result) =>
          found.push({ slotIndex, outCard: baseDeck[slotIndex].card, inCard: card, lbLv, skillLv, maxSkillLv, stage: stageId, ...result });

        if (stageId === 'none') {
          if (meetsTarget(base, target)) push(0, maxSkillLv, base);
          return;
        }

        if (stageId === 'skill') {
          /* 特技Lv を下げると総耐久は下がるので、高すぎるカードだけが対象。最大に近い Lv を優先 */
          if (base.totalHp <= target.hpTo) return;
          for (let lv = maxSkillLv - 1; lv >= 1; lv--) {
            const r = evalAt(0, lv);
            if (meetsTarget(r, target)) { push(0, lv, r); return; }
            if (r.totalHp < target.hpFrom) return;
          }
          return;
        }

        if (stageId === 'lb') {
          /* 限界突破Lv を上げると総耐久は上がるので、低すぎるカードだけが対象。
             総耐久は限界突破Lv に対して増える一方なので、目標の下限に届く最小の Lv を二分探索する */
          if (base.totalHp >= target.hpFrom) return;
          if (evalAt(ALT_SEARCH_LB_MAX, maxSkillLv).totalHp < target.hpFrom) return;
          let lo = 1, hi = ALT_SEARCH_LB_MAX;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (evalAt(mid, maxSkillLv).totalHp >= target.hpFrom) hi = mid; else lo = mid + 1;
          }
          const r = evalAt(lo, maxSkillLv);
          if (meetsTarget(r, target)) push(lo, maxSkillLv, r);
        }
      });
    });
    return found;
  }

  /**
   * 代替候補を探す。
   * target: { hpFrom, hpTo, count, lvFrom, lvTo, baseDamage, baseLv, gaugeInit }
   * 戻り値: { candidates, stage, includesSlot1, evaluated }
   *
   * 探す順番
   *   1. スロット1 以外の交換 → 見つからなければスロット1 の交換
   *   2. それぞれで、調整なし → 特技Lv 調整 → 限界突破Lv 調整（見つかった段階で止める）
   */
  function search({ baseDeck, target, ctx = getDeckCalcContext(), maxSwaps = ALT_SEARCH_MAX_SWAPS }) {
    if (maxSwaps !== 1) throw new Error('代替候補検索はいまは 1 枚交換のみ対応しています');

    const deckIds = new Set(baseDeck.filter(Boolean).map(s => s.card.id));
    const cards = Storage.cards.getAll().filter(c =>
      ALT_SEARCH_RARITIES.includes(c.rarity) && !deckIds.has(c.id));

    const filled = baseDeck.map((s, i) => (s ? i : -1)).filter(i => i >= 0);
    const phases = [
      { includesSlot1: false, slots: filled.filter(i => i !== 0) },
      { includesSlot1: true,  slots: filled.filter(i => i === 0) },
    ];

    let evaluated = 0;
    for (const phase of phases) {
      if (!phase.slots.length) continue;
      const cache = new Map();
      for (const stage of ALT_SEARCH_STAGES) {
        const candidates = findSingleSwaps(baseDeck, phase.slots, cards, stage.id, target, ctx, cache);
        evaluated = Math.max(evaluated, cache.size);
        if (candidates.length) {
          return { candidates: sortCandidates(candidates), stage, includesSlot1: phase.includesSlot1, evaluated };
        }
      }
    }
    return { candidates: [], stage: null, includesSlot1: false, evaluated };
  }

  /**
   * 並び順
   *   owned（所持優先）: 所持 → 総耐久が高い（減らす量が少ない）→ スロット順
   *   tokko（特効カード優先）: 入れるカードの特効%が高い → 所持 → 総耐久 → スロット順
   */
  function sortCandidates(list, order = 'owned', eventTokko = null) {
    const owned = c => (Ownership.isOwned(c.inCard.id) ? 0 : 1);
    const tokko = c => { const t = eventTokko && eventTokko.get(c.inCard.id); return t ? num(t.pct) : -1; };
    const rest  = (a, b) => b.totalHp - a.totalHp || a.slotIndex - b.slotIndex ||
      a.inCard.cardName.localeCompare(b.inCard.cardName, 'ja');
    return list.sort(order === 'tokko'
      ? (a, b) => tokko(b) - tokko(a) || owned(a) - owned(b) || rest(a, b)
      : (a, b) => owned(a) - owned(b) || rest(a, b));
  }

  return { search, evaluate, meetsTarget, sortCandidates };
})();

/* ----------------------------------------------------------------
   画面（結果モーダル）
---------------------------------------------------------------- */
let _altSearchModal = null;

function _ensureAltSearchModal() {
  if (_altSearchModal) return _altSearchModal;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'altSearchOverlay';
  overlay.innerHTML = `
    <div class="modal modal-alt-search" role="dialog" aria-modal="true" aria-labelledby="altSearchTitle">
      <button class="modal-close" id="altSearchClose" aria-label="閉じる">&times;</button>
      <h3 class="panel-title" id="altSearchTitle">代替候補検索</h3>
      <div id="altSearchBody"></div>
    </div>`;
  document.body.appendChild(overlay);
  _altSearchModal = setupModal('altSearchOverlay', 'altSearchClose');
  return _altSearchModal;
}

function _altCardCell(card, eventTokko) {
  return `<div class="alt-card-name">${esc(card.cardName)}</div>
    <div class="alt-card-sub">${esc(card.charName || '')}${card.rarity ? ' / ' + esc(card.rarity) : ''}</div>
    ${eventTokkoBadge(card.id, eventTokko)}`;
}

/** 直近の検索結果（並び順の切り替えで使う） */
let _altSearchLast = null;

function _renderAltSearchResult(target, res, ctx, order = 'owned') {
  const head = `<div class="alt-search-target">
      ${target.lvFrom === target.lvTo ? `Lv${target.lvFrom}` : `Lv${target.lvFrom} ～ ${target.lvTo}`}
      で奥義を${target.count}回${target.count < OUGI_MAX_COUNT ? '以上' : ''}にする総耐久：
      <strong>${fmt(target.hpFrom)} ～ ${fmt(target.hpTo)}</strong>
    </div>`;

  if (!res.candidates.length) {
    return head + `<div class="empty-state">条件に合うカードが見つかりませんでした</div>
      <div class="alt-search-note">候補のレア度: ${ALT_SEARCH_RARITIES.join(' / ')}</div>`;
  }

  const eventTokko = ctx.eventTokko || null;
  AltSearch.sortCandidates(res.candidates, order, eventTokko);

  const showOwned = Ownership.getAll().size > 0;
  const showGauge = res.candidates.some(c => c.gaugeInit !== target.gaugeInit);
  const shown     = res.candidates.slice(0, ALT_SEARCH_DISPLAY_LIMIT);

  const notes = [
    `特効の計算: ${eventTokko ? `イベント特効設定${ctx.eventTokkoName ? `（${ctx.eventTokkoName}）` : ''}` : 'デッキシミュレーションの設定'}`,
    `調整: ${res.stage.label}`,
  ];
  if (res.includesSlot1) notes.push('スロット1以外の交換では見つからなかったため、スロット1の交換です（奥義が変わります）');

  const rows = shown.map(c => `
    <tr>
      <td>スロット${c.slotIndex + 1}</td>
      <td>${_altCardCell(c.outCard, eventTokko)}</td>
      <td>${_altCardCell(c.inCard, eventTokko)}</td>
      ${showOwned ? `<td>${Ownership.isOwned(c.inCard.id)
        ? '<span class="owned-badge on">所持</span>'
        : '<span class="owned-badge off">未所持</span>'}</td>` : ''}
      <td class="num">${c.skillLv} / ${c.maxSkillLv}</td>
      <td class="num">${c.lbLv}</td>
      <td class="num">${fmt(c.totalHp)}</td>
      ${showGauge ? `<td class="num">${c.gaugeInit}</td>` : ''}
    </tr>`).join('');

  return head + `
    <div class="alt-search-note">${notes.map(esc).join('<br>')}</div>
    ${eventTokko ? `<div class="alt-search-sort">
      <span class="alt-search-note">並び順</span>
      <label class="radio-label"><input type="radio" name="altSearchOrder" value="owned"${order === 'owned' ? ' checked' : ''}> 所持優先</label>
      <label class="radio-label"><input type="radio" name="altSearchOrder" value="tokko"${order === 'tokko' ? ' checked' : ''}> 特効カード優先</label>
    </div>` : ''}
    <div class="alt-search-note">${fmt(res.candidates.length)}件見つかりました${res.candidates.length > shown.length ? `（上位${shown.length}件を表示）` : ''}</div>
    <div class="csv-table-wrap alt-search-table-wrap">
      <table class="csv-table alt-search-table">
        <thead><tr>
          <th>交換</th><th>外すカード</th><th>入れるカード</th>
          ${showOwned ? '<th>所持</th>' : ''}
          <th>特技Lv</th><th>限突Lv</th><th>交換後総耐久</th>
          ${showGauge ? '<th>ゲージ初期値</th>' : ''}
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

/**
 * 代替候補検索を実行して結果をモーダルに表示する。
 * target: { hpFrom, hpTo, count, lvFrom, lvTo, baseDamage, baseLv, gaugeInit }
 */
function openAltSearch(ctx, target) {
  const modal  = _ensureAltSearchModal();
  const bodyEl = document.getElementById('altSearchBody');
  bodyEl.innerHTML = '<div class="empty-state">検索中…</div>';
  modal.open();

  /* 「検索中…」を先に描画させてから計算する */
  setTimeout(() => {
    try {
      const res = AltSearch.search({ baseDeck: deck.slice(), target, ctx });
      _altSearchLast = { target, res, ctx };
      bodyEl.innerHTML = _renderAltSearchResult(target, res, ctx);
    } catch (e) {
      console.error('[AltSearch]', e);
      bodyEl.innerHTML = `<div class="battle-error">検索中にエラーが発生しました: ${esc(e.message)}</div>`;
    }
  }, 30);
}

/* 並び順の切り替え */
document.addEventListener('change', e => {
  if (e.target.name !== 'altSearchOrder' || !_altSearchLast) return;
  const { target, res, ctx } = _altSearchLast;
  document.getElementById('altSearchBody').innerHTML = _renderAltSearchResult(target, res, ctx, e.target.value);
});
