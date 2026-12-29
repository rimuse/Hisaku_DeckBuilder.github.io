/**
 * deck.js — デッキシミュレーションページ
 * 依存: storage.js / utils.js / modal.js
 *
 * デッキの各スロットは { card: CardObject, lbLv: number } で管理する。
 * 限界突破Lv はカードのベース情報ではなく、デッキ構築時の可変項目。
 */

/* ----------------------------------------------------------------
   デッキ状態（5スロット）
   null | { card, lbLv }
---------------------------------------------------------------- */
let deck = Array(5).fill(null);
let _pickingSlot = -1;
/** カード選択時に呼ぶ処理（デッキのスロット以外から開いたとき。null ならデッキのスロットに入れる） */
let _pickCallback = null;
const cardPickerModal = setupModal('cardPickerOverlay', 'cardPickerClose');

/* ----------------------------------------------------------------
   限界突破補正
---------------------------------------------------------------- */
const LIMIT_BREAK_BONUS = { N: 3, R: 6, SR: 9, SSR: 12 };

function lbBonus(card, lbLv) {
  return num(lbLv) * (LIMIT_BREAK_BONUS[card.rarity] || 0);
}
function slotPower(slot) { return num(slot.card.power) + lbBonus(slot.card, slot.lbLv); }
function slotHp(slot)    { return num(slot.card.hp)    + lbBonus(slot.card, slot.lbLv); }

/* ----------------------------------------------------------------
   ページ初期化
---------------------------------------------------------------- */
function initDeckPage() {
  refreshTokutsuboSelect();
  renderDeckSlots();
  renderDeckStats();
  refreshWorkFilter();
  refreshGensakuFilter();
}

/* ----------------------------------------------------------------
   デッキスロット（5列グリッド）
---------------------------------------------------------------- */
function renderDeckSlots() {
  const container = document.getElementById('deckSlots');
  container.innerHTML = '';

  deck.forEach((slot, i) => {
    const col = document.createElement('div');
    col.className = 'deck-col';

    /* ---- カードスロット ---- */
    const slotEl = document.createElement('div');
    if (slot) {
      const { card, lbLv } = slot;
      slotEl.className = 'deck-col-slot';
      slotEl.innerHTML = `
        <div class="deck-col-slot-top">
          <div class="slot-badges">
            <span class="slot-rarity rarity-${esc(card.rarity)}">${esc(card.rarity)}</span>
            <span class="slot-attr attr-${esc(card.attribute)}">${esc(card.attribute)}</span>
            ${card.workName ? `<span class="slot-work">${esc(card.workName)}</span>` : ''}
          </div>
          <button class="slot-remove" data-slot="${i}" title="取り外す">&times;</button>
        </div>
        <div class="slot-card-name">${esc(card.cardName)} / ${esc(card.charName)}</div>
        <div class="slot-card-stats">脅:${fmt(card.power)} / 耐:${fmt(card.hp)}</div>
        <div class="slot-lb-row">
          <span class="slot-lb-label">限突Lv</span>
          <input type="number" class="slot-lb-input" min="0" max="200" value="${num(lbLv)}" data-slot="${i}">
        </div>`;
    } else {
      slotEl.className = 'deck-col-slot empty';
      slotEl.innerHTML = `<span class="slot-empty-label">カード ${i + 1}</span>`;
    }
    slotEl.addEventListener('click', e => {
      if (e.target.closest('.slot-remove, .slot-lb-input')) return;
      openCardPicker(i);
    });
    col.appendChild(slotEl);

    /* ---- 特技Lv ---- */
    if (slot && slot.card.skillId) {
      const skillObj   = Storage.skills.get(slot.card.skillId);
      const maxSkillLv = skillObj && skillObj.maxSkillLv ? num(skillObj.maxSkillLv) : 1;
      const skillEl = document.createElement('div');
      skillEl.className = 'deck-col-skill';
      skillEl.innerHTML = `
        <span class="slot-skill-label">特技Lv</span>
        <input type="number" class="slot-skill-input" min="1" max="${maxSkillLv}" value="${num(slot.skillLv) || 1}" data-slot="${i}">`;
      col.appendChild(skillEl);
    }

    /* ---- 特効チェックボックス ---- */
    if (slot) {
      const checksEl = document.createElement('div');
      checksEl.className = 'deck-col-checks';
      checksEl.innerHTML = `
        <label class="deck-check-label">
          <input type="checkbox" class="slot-tokko-check" data-slot="${i}"${slot.isTokkoTarget ? ' checked' : ''}>
          特効効果対象
        </label>
        <label class="deck-check-label">
          <input type="checkbox" class="slot-new-tokko-check" data-slot="${i}"${slot.isNewCardTokko ? ' checked' : ''}>
          新カード特効
        </label>`;
      col.appendChild(checksEl);
    }

    container.appendChild(col);
  });

  /* 取り外しボタン */
  container.querySelectorAll('.slot-remove').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      deck[+btn.dataset.slot] = null;
      renderDeckSlots();
      renderDeckStats();
    });
  });

  /* 限突Lv 入力 */
  container.querySelectorAll('.slot-lb-input').forEach(input => {
    input.addEventListener('input', e => {
      const idx = +e.target.dataset.slot;
      if (deck[idx]) {
        deck[idx].lbLv = Math.min(200, Math.max(0, num(e.target.value)));
        renderDeckStats();
      }
    });
    input.addEventListener('blur', e => {
      const idx = +e.target.dataset.slot;
      if (deck[idx]) e.target.value = deck[idx].lbLv;
    });
  });

  /* 特技Lv 入力 */
  container.querySelectorAll('.slot-skill-input').forEach(input => {
    input.addEventListener('input', e => {
      const idx = +e.target.dataset.slot;
      if (deck[idx]) {
        const maxLv = num(e.target.max) || 1;
        deck[idx].skillLv = Math.min(maxLv, Math.max(1, num(e.target.value)));
        renderDeckStats();
      }
    });
    input.addEventListener('blur', e => {
      const idx = +e.target.dataset.slot;
      if (deck[idx]) e.target.value = deck[idx].skillLv || 1;
    });
  });

  /* 特効チェックボックス */
  container.querySelectorAll('.slot-tokko-check').forEach(input => {
    input.addEventListener('change', e => {
      const idx = +e.target.dataset.slot;
      if (deck[idx]) { deck[idx].isTokkoTarget = e.target.checked; renderDeckStats(); }
    });
  });
  container.querySelectorAll('.slot-new-tokko-check').forEach(input => {
    input.addEventListener('change', e => {
      const idx = +e.target.dataset.slot;
      if (deck[idx]) { deck[idx].isNewCardTokko = e.target.checked; renderDeckStats(); }
    });
  });
}

/* ----------------------------------------------------------------
   カード選択ピッカーを開く
---------------------------------------------------------------- */
function openCardPicker(slotIndex) {
  _pickingSlot  = slotIndex;
  _pickCallback = null;
  document.getElementById('cardPickerTitle').textContent = `カードを選択 — スロット ${slotIndex + 1}`;
  _openCardPickerModal();
}

/**
 * デッキのスロット以外の用途でカード選択画面を開く（イベント特効設定など）。
 * onPick(card) は選択されたカードを受け取る。
 */
function openCardPickerFor(title, onPick) {
  _pickingSlot  = -1;
  _pickCallback = onPick;
  document.getElementById('cardPickerTitle').textContent = title;
  _openCardPickerModal();
}

function _openCardPickerModal() {
  document.getElementById('filterOwned').checked = false;  // デフォルトは全カード表示
  refreshWorkFilter();
  refreshGensakuFilter();
  renderCardGrid();
  cardPickerModal.open();
}

/* ----------------------------------------------------------------
   カードグリッド（カード選択ピッカー内）
---------------------------------------------------------------- */
function renderCardGrid() {
  const cardName      = document.getElementById('filterCardName').value.trim().toLowerCase();
  const cardNameExact = document.getElementById('filterCardNameExact').checked;
  const charName      = document.getElementById('filterCharName').value.trim().toLowerCase();
  const skill   = document.getElementById('filterSkill').value.trim().toLowerCase();
  const ougi    = document.getElementById('filterOugi').value.trim().toLowerCase();
  const rar     = document.getElementById('filterRarity').value;
  const attr    = document.getElementById('filterAttribute').value;
  const work    = document.getElementById('filterWork').value;
  const gensaku = document.getElementById('filterGensaku').value;
  const owned   = document.getElementById('filterOwned').checked;
  const grid    = document.getElementById('cardGrid');

  let cards = Storage.cards.getAll();
  if (owned)   cards = cards.filter(c => Ownership.isOwned(c.id));
  if (cardName) cards = cards.filter(c => {
    const name = (c.cardName || '').toLowerCase();
    return cardNameExact ? name === cardName : name.includes(cardName);
  });
  if (charName) cards = cards.filter(c => (c.charName || '').toLowerCase().includes(charName));
  if (skill)   cards = cards.filter(c => {
    const s = c.skillId ? Storage.skills.get(c.skillId) : null;
    return s && s.name.toLowerCase().includes(skill);
  });
  if (ougi)    cards = cards.filter(c => {
    const o = c.ougiId ? Storage.ougi.get(c.ougiId) : null;
    return o && o.name.toLowerCase().includes(ougi);
  });
  if (rar)     cards = cards.filter(c => c.rarity    === rar);
  if (attr)    cards = cards.filter(c => c.attribute === attr);
  if (work)    cards = cards.filter(c => c.workName  === work);
  if (gensaku) cards = cards.filter(c => c.gensaku   === gensaku);

  cards = applySkillEffectFilter(cards);

  if (!cards.length) {
    grid.innerHTML = '<div class="empty-state">カードが見つかりません</div>';
    return;
  }

  const inDeckIds = new Set(deck.filter(Boolean).map(s => s.card.id));
  grid.innerHTML = cards.map(c => {
    const skill = c.skillId ? Storage.skills.get(c.skillId) : null;
    const ougi  = c.ougiId  ? Storage.ougi.get(c.ougiId)   : null;
    return `
    <div class="card-thumb${inDeckIds.has(c.id) ? ' in-deck' : ''}" data-id="${esc(c.id)}" title="${esc(c.cardName)}">
      <div class="card-thumb-badges">
        <span class="card-thumb-rarity rarity-${esc(c.rarity)}">${esc(c.rarity)}</span>
        <span class="card-thumb-attr attr-${esc(c.attribute)}">${esc(c.attribute)}</span>
        ${c.workName ? `<span class="card-thumb-work">${esc(c.workName)}</span>` : ''}
      </div>
      <div class="card-thumb-name">${esc(c.cardName)}</div>
      <div class="card-thumb-char">${esc(c.charName)}</div>
      <div class="card-thumb-stat">脅迫力：${fmt(c.power)}</div>
      <div class="card-thumb-stat">耐久力：${fmt(c.hp)}</div>
      <div class="card-thumb-stat">${skill ? esc(skill.name) : '—'}</div>
      <div class="card-thumb-stat">${ougi  ? esc(ougi.name)  : '—'}</div>
    </div>`;
  }).join('');

  grid.querySelectorAll('.card-thumb').forEach(el => {
    el.addEventListener('click', () => onCardThumbClick(el.dataset.id));
  });
}

/* ----------------------------------------------------------------
   特技効果による絞り込み（カード選択ピッカー用）
---------------------------------------------------------------- */
function normalizeSkillTargets(skill) {
  return skill.targets?.length ? skill.targets
    : (skill.target && skill.target.type !== 'all' ? [skill.target] : []);
}

function skillEffectTargetFilterActive() {
  return !!(
    document.getElementById('filterSkillTargetChar').value.trim() ||
    document.getElementById('filterSkillTargetAttr').value ||
    document.getElementById('filterSkillTargetWork').value ||
    document.getElementById('filterSkillTargetOwnerDependent').checked
  );
}

function skillEffectContentFilterActive() {
  return !!(
    document.getElementById('filterSkillEnduranceMin').value.trim() ||
    document.getElementById('filterSkillThreatMin').value.trim()
  );
}

function matchesSkillTargetFilter(skill) {
  if (!skill) return false;
  const targets = normalizeSkillTargets(skill);
  if (!targets.length) return true; /* 対象が全体の特技は常にヒット */

  const charVal  = document.getElementById('filterSkillTargetChar').value.trim().toLowerCase();
  const attrVal  = document.getElementById('filterSkillTargetAttr').value;
  const workVal  = document.getElementById('filterSkillTargetWork').value;
  const logic    = document.querySelector('input[name="skillTargetLogic"]:checked').value;
  const includeOwnerDependent = document.getElementById('filterSkillTargetOwnerDependent').checked;

  const checks = [];
  if (charVal) checks.push(targets.some(t => t.type === 'character' && (t.value || '').toLowerCase().includes(charVal)));
  if (attrVal) checks.push(targets.some(t => t.type === 'attribute' && t.value === attrVal));
  if (workVal) checks.push(targets.some(t => t.type === 'work'      && t.value === workVal));
  const valueMatch = checks.length ? (logic === 'and' ? checks.every(Boolean) : checks.some(Boolean)) : false;

  const ownerMatch = includeOwnerDependent && targets.some(t =>
    t.type === 'owner_character' || t.type === 'owner_work' || t.type === 'owner_attribute');

  return valueMatch || ownerMatch;
}

function matchesSkillContentFilter(skill) {
  if (!skill) return false;
  const enduranceMin = document.getElementById('filterSkillEnduranceMin').value.trim();
  const threatMin    = document.getElementById('filterSkillThreatMin').value.trim();
  const logic        = document.querySelector('input[name="skillContentLogic"]:checked').value;

  const eMax = skill.noEffect ? 0 : num(skill.endurancePctMax ?? skill.endurancePct);
  const tMax = skill.noEffect ? 0 : num(skill.threatPctMax    ?? skill.threatPct);

  const checks = [];
  if (enduranceMin) checks.push(eMax >= Number(enduranceMin));
  if (threatMin)    checks.push(tMax >= Number(threatMin));

  return logic === 'and' ? checks.every(Boolean) : checks.some(Boolean);
}

function applySkillEffectFilter(cards) {
  const targetActive  = skillEffectTargetFilterActive();
  const contentActive = skillEffectContentFilterActive();
  if (!targetActive && !contentActive) return cards;

  return cards.filter(c => {
    const skill = c.skillId ? Storage.skills.get(c.skillId) : null;
    if (targetActive  && !matchesSkillTargetFilter(skill))  return false;
    if (contentActive && !matchesSkillContentFilter(skill)) return false;
    return true;
  });
}

function onCardThumbClick(cardId) {
  const card = Storage.cards.get(cardId);
  if (!card) return;
  if (_pickCallback) {
    const cb = _pickCallback;
    _pickCallback = null;
    cardPickerModal.close();
    cb(card);
    return;
  }
  if (_pickingSlot < 0) return;
  deck[_pickingSlot] = { card, lbLv: 0, skillLv: 1, ougiLv: 1, isTokkoTarget: false, isNewCardTokko: false };
  cardPickerModal.close();
  _pickingSlot = -1;
  renderDeckSlots();
  renderDeckStats();
}

/* ----------------------------------------------------------------
   カード詳細モーダル
---------------------------------------------------------------- */
function openCardDetail(card) {
  const skill = card.skillId ? Storage.skills.get(card.skillId) : null;
  const ougi  = card.ougiId  ? Storage.ougi.get(card.ougiId)   : null;
  document.getElementById('cardModalContent').innerHTML = `
    <div class="card-detail-name">${esc(card.cardName)}</div>
    ${detailRow('キャラクター', card.charName)}
    ${card.gensaku ? detailRow('原作', card.gensaku) : ''}
    ${detailRow('作品', card.workName || '—')}
    ${detailRow('レア度', `<span class="rarity-${esc(card.rarity)}">${esc(card.rarity)}</span>`)}
    ${detailRow('属性', `<span class="attr-${esc(card.attribute)}">${esc(card.attribute)}</span>`)}
    ${detailRow('脅迫力 (Lv100)', fmt(card.power))}
    ${detailRow('耐久力 (Lv100)', fmt(card.hp))}
    ${detailRow('限突補正/Lv', `+${LIMIT_BREAK_BONUS[card.rarity] || 0}`)}
    ${detailRow('特技', skill ? esc(skill.name) : '—')}
    ${detailRow('奥義',   ougi  ? esc(ougi.name)  : '—')}`;
  cardModal.open();
}

function detailRow(key, val) {
  return `<div class="card-detail-row"><span class="card-detail-key">${key}</span><span class="card-detail-value">${val}</span></div>`;
}

/* ----------------------------------------------------------------
   デッキ最終値の計算（バトルシミュレーション / 代替候補検索からも使用）
---------------------------------------------------------------- */

/**
 * 計算に使う画面の設定値と特技表をまとめて取得する。
 * 何度も計算するとき（代替候補検索など）は1回だけ作って使い回す。
 */
function getDeckCalcContext() {
  const fukyoPowerEl = document.getElementById('fukyoPowerLv');
  const fukuyoHpEl   = document.getElementById('fukuyoHpLv');
  const powerLv = Math.min(num(fukyoPowerEl.max) || 50, Math.max(1, num(fukyoPowerEl.value) || 1));
  const hpLv    = Math.min(num(fukuyoHpEl.max)   || 50, Math.max(1, num(fukuyoHpEl.value)   || 1));
  return {
    skillById:       Object.fromEntries(Storage.skills.getAll().map(s => [s.id, s])),
    tokutsuboChar:   document.getElementById('tokutsuboChar').value,
    tokutsuboLv:     +document.getElementById('tokutsuboLv').value || 1,
    fukyoPowerPct:   fukyoLvToPct(powerLv),
    fukyoHpPct:      fukyoLvToPct(hpLv),
    tokkoPct:        num(document.getElementById('tokkoEffectPct').value)        || 0,
    newCardTokkoPct: num(document.getElementById('newCardTokkoEffectPct').value) || 0,
  };
}

function calcDeckTotals(slots = deck.filter(Boolean), ctx = getDeckCalcContext()) {
  const activations = calcSkillActivations(slots, ctx);

  const skillThreat = activations.filter(a => a.active).reduce((s, a) => s + a.threatBuff, 0);
  const skillHp     = activations.filter(a => a.active).reduce((s, a) => s + a.hpBuff,     0);

  const baseThreat = slots.reduce((s, slot) => s + num(slot.card.power), 0);
  const baseHp     = slots.reduce((s, slot) => s + num(slot.card.hp),    0);
  const lbThreat   = slots.reduce((s, slot) => s + lbBonus(slot.card, slot.lbLv), 0);
  const lbHp       = slots.reduce((s, slot) => s + lbBonus(slot.card, slot.lbLv), 0);

  const { threat: tokuboThreat, hp: tokuboHp } = calcTokutsuboBonus(slots, ctx);
  const { fukyoThreat, fukyoHp, tokkoThreat: corrTokkoThreat, tokkoHp: corrTokkoHp, newCardTokkoThreat: corrNewTokkoThreat, newCardTokkoHp } = calcCorrectionBonus(slots, ctx);

  const totalThreat = baseThreat + lbThreat + skillThreat + tokuboThreat + fukyoThreat + corrTokkoThreat + corrNewTokkoThreat;
  const totalHp     = baseHp     + lbHp     + skillHp     + tokuboHp     + fukyoHp + corrTokkoHp + newCardTokkoHp;

  return {
    activations, baseThreat, baseHp, lbThreat, lbHp, skillThreat, skillHp,
    tokuboThreat, tokuboHp, fukyoThreat, fukyoHp, corrTokkoThreat, corrTokkoHp,
    corrNewTokkoThreat, newCardTokkoHp, totalThreat, totalHp
  };
}

/* ----------------------------------------------------------------
   デッキ統計 & スキル発動状況
---------------------------------------------------------------- */
function renderDeckStats() {
  const slots   = deck.filter(Boolean);
  const statsEl = document.getElementById('deckStats');
  const skillEl = document.getElementById('deckSkillStatus');

  renderDeckOugiInfo();

  if (!slots.length) {
    statsEl.innerHTML = '<div class="empty-state">カードを選択してください</div>';
    skillEl.innerHTML = '';
    return;
  }

  const {
    activations, baseThreat, baseHp, lbThreat, lbHp, skillThreat, skillHp,
    tokuboThreat, tokuboHp, fukyoThreat, fukyoHp, corrTokkoThreat, corrTokkoHp,
    corrNewTokkoThreat, newCardTokkoHp, totalThreat, totalHp
  } = calcDeckTotals(slots);

  const attrStr = Object.entries(
    slots.reduce((acc, s) => { acc[s.card.attribute] = (acc[s.card.attribute] || 0) + 1; return acc; }, {})
  ).map(([k, v]) => `${k}×${v}`).join(' / ');

  function buffParts(lb, skill, tokubo, fukuyo, tokko, newTokko) {
    const parts = [];
    if (lb       > 0) parts.push(`<span class="stat-buff lb">+${fmt(lb)} 限突</span>`);
    if (skill    > 0) parts.push(`<span class="stat-buff skill">+${fmt(skill)} 特技</span>`);
    if (tokubo   > 0) parts.push(`<span class="stat-buff tokubo">+${fmt(tokubo)} 特壺</span>`);
    if (fukuyo   > 0) parts.push(`<span class="stat-buff fukuyo">+${fmt(fukuyo)} 布教</span>`);
    if (tokko    > 0) parts.push(`<span class="stat-buff tokko">+${fmt(tokko)} 特効</span>`);
    if (newTokko > 0) parts.push(`<span class="stat-buff new-tokko">+${fmt(newTokko)} 新特効</span>`);
    return parts.join('');
  }

  function detailParens(base, ...buffs) {
    return `<span class="stat-detail">（基本 ${fmt(base)}${buffParts(...buffs)}）</span>`;
  }

  statsEl.innerHTML = `
    <div class="stat-row"><span class="stat-label">最終総脅迫力</span><span class="stat-value">${fmt(totalThreat)}${detailParens(baseThreat, lbThreat, skillThreat, tokuboThreat, fukyoThreat, corrTokkoThreat, corrNewTokkoThreat)}</span></div>
    <div class="stat-row"><span class="stat-label">最終総耐久力</span><span class="stat-value">${fmt(totalHp)}${detailParens(baseHp, lbHp, skillHp, tokuboHp, fukyoHp, corrTokkoHp, newCardTokkoHp)}</span></div>
    <div class="stat-row"><span class="stat-label">属性内訳</span><span class="stat-value">${attrStr || '—'}</span></div>`;

  if (!activations.length) { skillEl.innerHTML = ''; return; }

  skillEl.innerHTML = '<div class="skill-status-title">特技発動状況</div>' +
    activations.map(a => {
      const badge = a.active
        ? '<span class="status-badge on">発動中</span>'
        : '<span class="status-badge off">未発動</span>';
      const lvLabel = (!a.skill.noEffect && a.skill.maxSkillLv) ? ` (特技Lv${a.skillLv})` : '';
      const effects = a.skill.noEffect
        ? '効果なし'
        : ([
            a.tPct ? `脅迫力 +${a.tPct}%` : '',
            a.ePct ? `耐久力 +${a.ePct}%` : ''
          ].filter(Boolean).join(' / ') || '効果なし');
      const targetStr = !a.resolvedTargets?.length
        ? '全体'
        : a.resolvedTargets.map(t => `${condLabel(t.type)}: ${esc(t.value)}`).join(' または ');
      const condStr = formatConditionGroups(getSkillConditionGroups(a.skill));
      return `<div class="skill-status-item${a.active ? ' active' : ''}">
        <div class="skill-status-header">
          <span class="skill-status-name">${esc(a.skill.name)}${lvLabel}</span>${badge}
        </div>
        <div class="skill-status-detail">発動条件: ${condStr}</div>
        <div class="skill-status-detail">${effects}（対象: ${targetStr}）</div>
      </div>`;
    }).join('');
}

/* ----------------------------------------------------------------
   奥義情報（カードスロット1のカードの奥義のみ参照）
---------------------------------------------------------------- */

/** 奥義Lv に応じた効果値（Lv1 = 最低値、最大Lv = 最大値 の線形補間） */
function calcOugiValue(ougi, ougiLv) {
  if (!ougi || ougi.noEffect) return null;
  const isDamage = ougi.pattern === 'damage';
  const min   = num(isDamage ? ougi.minRate : ougi.minPct);
  const max   = num(isDamage ? ougi.maxRate : ougi.maxPct);
  const maxLv = Math.max(1, num(ougi.maxLv) || 1);
  const lv    = Math.min(maxLv, Math.max(1, num(ougiLv) || 1));
  const value = maxLv === 1 ? min : min + (max - min) * (lv - 1) / (maxLv - 1);
  return { pattern: isDamage ? 'damage' : 'power', value: Math.round(value * 100) / 100, lv, maxLv };
}

function ougiEffectText(ougi, ougiLv) {
  const v = calcOugiValue(ougi, ougiLv);
  if (!v) return '効果なし';
  return v.pattern === 'damage'
    ? `ダメージ ${fmt(v.value)}倍（${fmt(ougi.minRate)}→${fmt(ougi.maxRate)}倍）`
    : `脅迫力 +${fmt(v.value)}%（${fmt(ougi.minPct)}→${fmt(ougi.maxPct)}%）`;
}

function renderDeckOugiInfo() {
  const el   = document.getElementById('deckOugiInfo');
  const slot = deck[0];
  if (!slot) { el.innerHTML = ''; return; }

  const ougi = slot.card.ougiId ? Storage.ougi.get(slot.card.ougiId) : null;
  const title = '<div class="skill-status-title">奥義（スロット1）</div>';

  if (!ougi) {
    el.innerHTML = title + '<div class="skill-status-item"><div class="skill-status-detail">奥義なし</div></div>';
    return;
  }

  if (ougi.noEffect) {
    el.innerHTML = title + `<div class="skill-status-item">
      <div class="skill-status-header"><span class="skill-status-name">${esc(ougi.name)}</span></div>
      <div class="skill-status-detail">効果なし</div>
    </div>`;
    return;
  }

  const maxLv = Math.max(1, num(ougi.maxLv) || 1);
  slot.ougiLv = Math.min(maxLv, Math.max(1, num(slot.ougiLv) || 1));

  el.innerHTML = title + `<div class="skill-status-item">
    <div class="skill-status-header">
      <span class="skill-status-name">${esc(ougi.name)}</span>
      <span class="slot-skill-label">奥義Lv</span>
      <input type="number" id="deckOugiLv" class="slot-skill-input" min="1" max="${maxLv}" value="${slot.ougiLv}">
      <span class="slot-skill-label">/ ${maxLv}</span>
    </div>
    <div class="skill-status-detail">対象: ${esc(_ougiTargetLabel(ougi.targets))}</div>
    <div class="skill-status-detail" id="deckOugiEffect">${ougiEffectText(ougi, slot.ougiLv)}</div>
  </div>`;

  const input = document.getElementById('deckOugiLv');
  /* 入力中は効果欄だけ更新（再描画でフォーカスが外れないように） */
  input.addEventListener('input', () => {
    if (!deck[0]) return;
    deck[0].ougiLv = Math.min(maxLv, Math.max(1, num(input.value) || 1));
    document.getElementById('deckOugiEffect').textContent = ougiEffectText(ougi, deck[0].ougiLv);
  });
  input.addEventListener('blur', () => { if (deck[0]) input.value = deck[0].ougiLv; });
}

/* ----------------------------------------------------------------
   特技発動計算（純粋関数）
   ※ バフ計算のベースは 限界突破補正後の実効値
   ※ owner_character / owner_attribute は所有カードの値で動的解決
---------------------------------------------------------------- */
function calcSkillActivations(slots, ctx = getDeckCalcContext()) {
  const skillById = ctx.skillById;

  /* スロットごとに1エントリ生成（同じ特技でも複数枚分を個別に扱う） */
  return slots
    .filter(slot => slot.card.skillId && skillById[slot.card.skillId])
    .map(slot => {
      const skill     = skillById[slot.card.skillId];
      const skillLv   = slot.skillLv       || 1;
      const ownerChar = slot.card.charName  || '';
      const ownerWork = slot.card.workName  || '';
      const ownerAttr = slot.card.attribute || '';

      /* 新形式（init + rise）があれば Lv に応じて計算、なければ旧 threatPct を使用 */
      const tPct = skill.threatPctInit !== undefined
        ? num(skill.threatPctInit) + num(skill.threatRise) * (skillLv - 1)
        : num(skill.threatPct);
      const ePct = skill.endurancePctInit !== undefined
        ? num(skill.endurancePctInit) + num(skill.enduranceRise) * (skillLv - 1)
        : num(skill.endurancePct);

      /* 条件の owner タイプを所有者情報で解決 */
      const resolveOwnerCond = cond => {
        if (cond.type === 'owner_character') return { ...cond, type: 'character', value: ownerChar };
        if (cond.type === 'owner_work')      return { ...cond, type: 'work',      value: ownerWork };
        if (cond.type === 'owner_attribute') return { ...cond, type: 'attribute', value: ownerAttr };
        return cond;
      };
      const matchCond = (cond, c) => {
        if (cond.type === 'character') return c.charName  === cond.value;
        if (cond.type === 'work')      return c.workName  === cond.value;
        if (cond.type === 'attribute') return c.attribute === cond.value;
        return false;
      };

      /* 発動条件（OR グループ）: グループ間は OR、グループ内の条件は AND */
      const conditionGroups = getSkillConditionGroups(skill).map(g => ({
        minCount:   g.minCount,
        conditions: (g.conditions || []).map(resolveOwnerCond),
      }));

      const active = conditionGroups.length === 0 || conditionGroups.some(g => {
        if (!g.conditions.length) return true;
        if (g.minCount !== undefined) {
          /* 新形式: グループ内の全条件に一致するカード数を合算して比較 */
          const count = slots.filter(s => g.conditions.every(cond => matchCond(cond, s.card))).length;
          return count >= num(g.minCount);
        }
        /* 旧データ互換: 各条件を独立カウントして AND 評価 */
        return g.conditions.every(cond => {
          const count = slots.filter(s => matchCond(cond, s.card)).length;
          return count >= num(cond.minCount || 1);
        });
      });

      /* 発動対象の正規化（旧 target 単体形式との後方互換）と owner タイプ解決 */
      const rawTargets = skill.targets?.length ? skill.targets
        : (skill.target && skill.target.type !== 'all' ? [skill.target] : []);
      const resolvedTargets = rawTargets.map(t => {
        if (t.type === 'owner_character') return { type: 'character', value: ownerChar };
        if (t.type === 'owner_work')      return { type: 'work',      value: ownerWork };
        if (t.type === 'owner_attribute') return { type: 'attribute', value: ownerAttr };
        return t;
      });

      /* 対象スロット抽出（空 = 全体、複数要素は OR） */
      const targetSlots = active ? slots.filter(s => {
        if (!resolvedTargets.length) return true;
        const c = s.card;
        return resolvedTargets.some(rt => {
          if (rt.type === 'character') return c.charName  === rt.value;
          if (rt.type === 'work')      return c.workName  === rt.value;
          if (rt.type === 'attribute') return c.attribute === rt.value;
          return false;
        });
      }) : [];

      return {
        skill,
        active,
        skillLv,
        tPct,
        ePct,
        resolvedTargets,
        threatBuff: Math.round(targetSlots.reduce((s, slot) => s + slotPower(slot) * tPct / 100, 0)),
        hpBuff:     Math.round(targetSlots.reduce((s, slot) => s + slotHp(slot)    * ePct / 100, 0))
      };
    });
}

/* ----------------------------------------------------------------
   布教Lv → 増加率%
---------------------------------------------------------------- */
function fukyoLvToPct(lv) {
  const n = Math.min(50, Math.max(1, Math.round(lv)));
  if (n <= 1) return 0;
  if (n <= 26) return (n - 1) * 0.20;
  return 5.00 + (n - 26) * 0.10;
}

/* ----------------------------------------------------------------
   補正系計算（純粋関数）
   布教Lv: 全カードの脅迫力・耐久力それぞれに増加率%を適用
   特効%: 全カードの耐久力に指定%を適用
---------------------------------------------------------------- */
function calcCorrectionBonus(slots, ctx = getDeckCalcContext()) {
  const { fukyoPowerPct, fukyoHpPct, tokkoPct, newCardTokkoPct } = ctx;

  /* イベント特効設定を使う場合（バトルシミュレーション）: 特効カードの設定から各カードの%を決める */
  if (ctx.eventTokko) {
    const fukyoThreat = Math.round(slots.reduce((s, slot) => s + slotPower(slot) * fukyoPowerPct / 100, 0));
    const fukyoHp     = Math.round(slots.reduce((s, slot) => s + slotHp(slot)    * fukyoHpPct    / 100, 0));
    const { tokkoThreat, tokkoHp, newCardTokkoThreat, newCardTokkoHp } = calcEventTokkoBonus(slots, ctx.eventTokko);
    return { fukyoThreat, fukyoHp, tokkoThreat, tokkoHp, newCardTokkoThreat, newCardTokkoHp, fukyoPowerPct, fukyoHpPct, tokkoPct: 0, newCardTokkoPct: 0 };
  }

  const fukyoThreat    = Math.round(slots.reduce((s, slot) => s + slotPower(slot) * fukyoPowerPct / 100, 0));
  const fukyoHp        = Math.round(slots.reduce((s, slot) => s + slotHp(slot)    * fukyoHpPct    / 100, 0));
  const tokkoThreat    = Math.round(slots.filter(slot => slot.isTokkoTarget)
    .reduce((s, slot) => s + slotPower(slot) * tokkoPct        / 100, 0));
  const tokkoHp        = Math.round(slots.filter(slot => slot.isTokkoTarget)
    .reduce((s, slot) => s + slotHp(slot)    * tokkoPct        / 100, 0));
  const newCardTokkoThreat = Math.round(slots.filter(slot => slot.isNewCardTokko)
    .reduce((s, slot) => s + slotPower(slot) * newCardTokkoPct / 100, 0));
  const newCardTokkoHp = Math.round(slots.filter(slot => slot.isNewCardTokko)
    .reduce((s, slot) => s + slotHp(slot)    * newCardTokkoPct / 100, 0));

  return { fukyoThreat, fukyoHp, tokkoThreat, tokkoHp, newCardTokkoThreat, newCardTokkoHp, fukyoPowerPct, fukyoHpPct, tokkoPct, newCardTokkoPct };
}

/* ----------------------------------------------------------------
   特壺計算（純粋関数）
   対象キャラクターの限突補正後ステータスに特壺Lv%を加算
---------------------------------------------------------------- */
/**
 * イベント特効設定による特効 / 新特効の上乗せ。
 * eventTokko: Map<cardId, { type: 'tokko' | 'new', pct, scope: 'all' | 'self' }>
 * 各カードが受ける%は、デッキ内の特効カードのうち
 *   効果範囲が「デッキ全体」のもの + 自分自身が「自身のみ」の特効カードならその%
 * を種類ごとに合計したもの。上乗せ = 値 × 合計% / 100。
 */
function calcEventTokkoBonus(slots, eventTokko) {
  const holders = slots
    .map(slot => ({ slot, t: eventTokko.get(slot.card.id) }))
    .filter(h => h.t);
  const pctFor = (slot, type) => holders.reduce((sum, h) =>
    sum + (h.t.type === type && (h.t.scope === 'all' || h.slot === slot) ? num(h.t.pct) : 0), 0);

  let tokkoThreat = 0, tokkoHp = 0, newCardTokkoThreat = 0, newCardTokkoHp = 0;
  if (holders.length) {
    slots.forEach(slot => {
      const tPct = pctFor(slot, 'tokko'), nPct = pctFor(slot, 'new');
      tokkoThreat        += slotPower(slot) * tPct / 100;
      tokkoHp            += slotHp(slot)    * tPct / 100;
      newCardTokkoThreat += slotPower(slot) * nPct / 100;
      newCardTokkoHp     += slotHp(slot)    * nPct / 100;
    });
  }
  return {
    tokkoThreat:        Math.round(tokkoThreat),
    tokkoHp:            Math.round(tokkoHp),
    newCardTokkoThreat: Math.round(newCardTokkoThreat),
    newCardTokkoHp:     Math.round(newCardTokkoHp),
  };
}

function calcTokutsuboBonus(slots, ctx = getDeckCalcContext()) {
  const charName = ctx.tokutsuboChar;
  const lv       = ctx.tokutsuboLv;
  if (!charName) return { threat: 0, hp: 0 };
  const targets = slots.filter(s => s.card.charName === charName);
  return {
    threat: Math.round(targets.reduce((s, slot) => s + slotPower(slot) * lv / 100, 0)),
    hp:     Math.round(targets.reduce((s, slot) => s + slotHp(slot)    * lv / 100, 0))
  };
}

/* ----------------------------------------------------------------
   特壺キャラクター選択肢更新
---------------------------------------------------------------- */
function refreshTokutsuboSelect() {
  const sel   = document.getElementById('tokutsuboChar');
  const chars = distinctInGameOrder('charName');
  const prev  = sel.value;
  sel.innerHTML = '<option value="">特壺: なし</option>' +
    chars.map(c => `<option value="${esc(c)}"${c === prev ? ' selected' : ''}>${esc(c)}</option>`).join('');
}

/* ----------------------------------------------------------------
   作品フィルター更新
---------------------------------------------------------------- */
function refreshWorkFilter() {
  const works = distinctInGameOrder('workName');

  const sel  = document.getElementById('filterWork');
  const prev = sel.value;
  sel.innerHTML = '<option value="">作品: すべて</option>' +
    works.map(w => `<option value="${esc(w)}"${w === prev ? ' selected' : ''}>${esc(w)}</option>`).join('');

  const targetSel  = document.getElementById('filterSkillTargetWork');
  const targetPrev = targetSel.value;
  targetSel.innerHTML = '<option value="">対象作品: すべて</option>' +
    works.map(w => `<option value="${esc(w)}"${w === targetPrev ? ' selected' : ''}>${esc(w)}</option>`).join('');
}

function refreshGensakuFilter() {
  const sel      = document.getElementById('filterGensaku');
  const gensakus = distinctInGameOrder('gensaku');
  const prev     = sel.value;
  sel.innerHTML = '<option value="">原作: すべて</option>' +
    gensakus.map(g => `<option value="${esc(g)}"${g === prev ? ' selected' : ''}>${esc(g)}</option>`).join('');
}

/* ----------------------------------------------------------------
   イベントリスナー
---------------------------------------------------------------- */
document.getElementById('btnClearDeck').addEventListener('click', () => {
  deck = Array(5).fill(null);
  renderDeckSlots();
  renderDeckStats();
});

['filterCardName', 'filterCharName', 'filterSkill', 'filterOugi', 'filterRarity', 'filterAttribute', 'filterWork', 'filterGensaku'].forEach(id => {
  document.getElementById(id).addEventListener('input', renderCardGrid);
});
document.getElementById('filterOwned').addEventListener('change', renderCardGrid);
document.getElementById('filterCardNameExact').addEventListener('change', renderCardGrid);

['filterSkillTargetChar', 'filterSkillTargetAttr', 'filterSkillTargetWork', 'filterSkillEnduranceMin', 'filterSkillThreatMin'].forEach(id => {
  document.getElementById(id).addEventListener('input', renderCardGrid);
});
document.getElementById('filterSkillTargetOwnerDependent').addEventListener('change', renderCardGrid);
document.querySelectorAll('input[name="skillTargetLogic"]').forEach(el => el.addEventListener('change', renderCardGrid));
document.querySelectorAll('input[name="skillContentLogic"]').forEach(el => el.addEventListener('change', renderCardGrid));

document.getElementById('tokutsuboChar').addEventListener('change', renderDeckStats);
document.getElementById('tokutsuboLv').addEventListener('change', renderDeckStats);

['fukyoPowerLv', 'fukuyoHpLv'].forEach(id => {
  const el = document.getElementById(id);
  el.addEventListener('input', () => {
    renderDeckStats();
  });
  el.addEventListener('blur', () => {
    const max = num(el.max) || 50;
    const min = num(el.min) || 1;
    el.value = Math.min(max, Math.max(min, num(el.value) || min));
    renderDeckStats();
  });
});

['tokkoEffectPct', 'newCardTokkoEffectPct'].forEach(id => {
  document.getElementById(id).addEventListener('input', renderDeckStats);
});

/* ----------------------------------------------------------------
   デッキ保存 / 読み込み（localStorage）
   保存形式: { id, name, savedAt, tokutsuboChar, tokutsuboLv, slots[] }
   slots の各要素: { cardId, lbLv, skillLv, ougiLv } | null
---------------------------------------------------------------- */
const SAVED_DECKS_KEY = 'hisaku_saved_decks';
const MAX_SAVED_DECKS = 10;

const saveDeckModal   = setupModal('saveDeckOverlay',   'saveDeckClose');
const savedDecksModal = setupModal('savedDecksOverlay', 'savedDecksClose');

function getSavedDecks() {
  try { return JSON.parse(localStorage.getItem(SAVED_DECKS_KEY) || '[]'); }
  catch { return []; }
}

function persistSavedDecks(decks) {
  localStorage.setItem(SAVED_DECKS_KEY, JSON.stringify(decks));
}

function deckToSaveData() {
  return {
    tokutsuboChar: document.getElementById('tokutsuboChar').value,
    tokutsuboLv:   +document.getElementById('tokutsuboLv').value || 1,
    slots: deck.map(slot => slot ? { cardId: slot.card.id, lbLv: slot.lbLv, skillLv: slot.skillLv || 1, ougiLv: slot.ougiLv || 1 } : null)
  };
}

function applyDeckSaveData(data) {
  document.getElementById('tokutsuboChar').value = data.tokutsuboChar || '';
  document.getElementById('tokutsuboLv').value   = data.tokutsuboLv   || 1;
  deck = (data.slots || []).map(s => {
    if (!s) return null;
    const card = Storage.cards.get(s.cardId);
    return card ? { card, lbLv: s.lbLv || 0, skillLv: s.skillLv || 1, ougiLv: s.ougiLv || 1, isTokkoTarget: false, isNewCardTokko: false } : null;
  });
}

function doSaveDeck(name) {
  const saved = getSavedDecks();
  const data  = deckToSaveData();
  if (!data.slots.some(Boolean)) return 'デッキにカードがありません';
  if (saved.length >= MAX_SAVED_DECKS) return `保存できるデッキは最大 ${MAX_SAVED_DECKS} 件です`;
  saved.push({ id: 'deck_' + Date.now(), name: name || '名無しデッキ', savedAt: Date.now(), ...data });
  persistSavedDecks(saved);
  return null;
}

function overwriteSavedDeck(id) {
  const saved = getSavedDecks();
  const idx   = saved.findIndex(d => d.id === id);
  if (idx < 0) return;
  const data = deckToSaveData();
  if (!data.slots.some(Boolean)) { showToast('デッキにカードがありません', true); return; }
  saved[idx] = { ...saved[idx], ...data, savedAt: Date.now() };
  persistSavedDecks(saved);
  renderSavedDecksList();
  showToast('上書き保存しました');
}

function deleteSavedDeck(id) {
  persistSavedDecks(getSavedDecks().filter(d => d.id !== id));
  renderSavedDecksList();
}

function renderSavedDecksList() {
  const el    = document.getElementById('savedDecksList');
  const saved = getSavedDecks();

  document.getElementById('savedDecksCount').textContent = `${saved.length} / ${MAX_SAVED_DECKS} 件保存中`;

  if (!saved.length) {
    el.innerHTML = '<div class="empty-state">保存済みデッキはありません</div>';
    return;
  }

  el.innerHTML = saved.map(d => {
    const cardCount = (d.slots || []).filter(Boolean).length;
    const dateStr   = new Date(d.savedAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    return `<div class="saved-deck-item">
      <div class="saved-deck-info">
        <div class="saved-deck-name">${esc(d.name)}</div>
        <div class="saved-deck-meta">${cardCount}枚 &nbsp;·&nbsp; ${dateStr}</div>
      </div>
      <div class="saved-deck-actions">
        <button class="btn btn-sm btn-primary  saved-deck-load"      data-id="${esc(d.id)}">読み込む</button>
        <button class="btn btn-sm btn-secondary saved-deck-overwrite" data-id="${esc(d.id)}">上書き</button>
        <button class="btn btn-sm btn-danger    saved-deck-delete"    data-id="${esc(d.id)}">削除</button>
      </div>
    </div>`;
  }).join('');

  el.querySelectorAll('.saved-deck-load').forEach(btn => {
    btn.addEventListener('click', () => {
      const d = getSavedDecks().find(x => x.id === btn.dataset.id);
      if (!d) return;
      applyDeckSaveData(d);
      renderDeckSlots();
      renderDeckStats();
      savedDecksModal.close();
      showToast('デッキを読み込みました');
    });
  });

  el.querySelectorAll('.saved-deck-overwrite').forEach(btn => {
    btn.addEventListener('click', () => overwriteSavedDeck(btn.dataset.id));
  });

  el.querySelectorAll('.saved-deck-delete').forEach(btn => {
    btn.addEventListener('click', () =>
      openConfirm('このデッキを削除しますか？', () => deleteSavedDeck(btn.dataset.id))
    );
  });
}

/* 保存ボタン */
document.getElementById('btnSaveDeck').addEventListener('click', () => {
  const saved = getSavedDecks();
  document.getElementById('saveDeckName').value        = '';
  document.getElementById('saveDeckError').textContent = '';
  document.getElementById('saveDeckSlotInfo').textContent =
    `保存済み: ${saved.length} / ${MAX_SAVED_DECKS}`;
  saveDeckModal.open();
  setTimeout(() => document.getElementById('saveDeckName').focus(), 50);
});

document.getElementById('saveDeckConfirm').addEventListener('click', () => {
  const name = document.getElementById('saveDeckName').value.trim() || '名無しデッキ';
  const err  = doSaveDeck(name);
  if (err) { document.getElementById('saveDeckError').textContent = err; return; }
  saveDeckModal.close();
  showToast('デッキを保存しました');
});

document.getElementById('saveDeckName').addEventListener('keydown', e => {
  if (e.key === 'Enter') document.getElementById('saveDeckConfirm').click();
});

/* 保存済み一覧ボタン */
document.getElementById('btnOpenSavedDecks').addEventListener('click', () => {
  renderSavedDecksList();
  savedDecksModal.open();
});
