/* Budżet wesela — logika aplikacji (bez frameworków, działa jako statyczna strona) */
(function () {
  'use strict';

  // ======================= Stałe =======================
  const STORAGE_KEY = 'budzetWesela.v1';
  const APP_ID = 'budzet-wesela';
  const FORMAT_VERSION = 1;

  const PRICING = {
    fixed:    { label: 'Stała kwota',  qty: false, unit: '' },
    perPlate: { label: 'Za talerzyk',  qty: false, unit: 'talerzyk', hint: 'dorośli + dzieci wg % + obsługa' },
    perGuest: { label: 'Za gościa',    qty: false, unit: 'gość', hint: 'dorośli + dzieci (każdy po równo)' },
    perAdult: { label: 'Za dorosłego', qty: false, unit: 'dorosły', hint: 'np. alkohol' },
    perHour:  { label: 'Za godzinę',   qty: true,  unit: 'godz.', qtyLabel: 'Liczba godzin' },
    perUnit:  { label: 'Za sztukę',    qty: true,  unit: 'szt.', qtyLabel: 'Liczba sztuk' },
  };
  const STATUSES = ['Oferta', 'Zarezerwowany', 'Umowa podpisana', 'Opłacony'];

  // Typowy podział budżetu (orientacyjnie, %)
  const DEFAULT_CATEGORIES = [
    ['Sala i catering', 42], ['Alkohol i napoje', 7], ['Muzyka (DJ / zespół)', 7], ['Foto i wideo', 9],
    ['Strój Panny Młodej', 5], ['Strój Pana Młodego', 2], ['Obrączki', 3], ['Dekoracje i kwiaty', 5],
    ['Ceremonia (kościół / USC)', 1.5], ['Transport', 2], ['Tort i słodki stół', 2.5], ['Zaproszenia i papeteria', 1],
    ['Noclegi dla gości', 3], ['Atrakcje', 3], ['Uroda (makijaż, fryzura)', 1.5], ['Podziękowania dla gości', 1],
    ['Inne', 4.5],
  ];
  const DEFAULT_SHARE = Object.fromEntries(DEFAULT_CATEGORIES);

  // ======================= Narzędzia =======================
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const num = (v, def = 0) => { const n = typeof v === 'number' ? v : parseNum(v); return Number.isFinite(n) ? n : def; };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const round2 = (n) => Math.round(n * 100) / 100;

  function parseNum(v) {
    if (v == null || v === '') return NaN;
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    let s = String(v).trim().replace(/\s| /g, '').replace(/zł|pln|%/gi, '');
    if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '');
    s = s.replace(',', '.');
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : NaN;
  }

  const fmtMoney0 = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: 'PLN', maximumFractionDigits: 0 });
  const fmtMoney2 = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: 'PLN', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtNum = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 1 });
  const money = (n) => fmtMoney0.format(Math.round(num(n)));
  const money2 = (n) => fmtMoney2.format(num(n));
  const signedMoney = (n) => (n > 0 ? '+' : '') + money(n);

  function todayISO() { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); }
  function daysBetween(aISO, bISO) { return Math.round((Date.parse(bISO) - Date.parse(aISO)) / 86400000); }
  function fmtDate(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    return `${d}.${m}.${y}`;
  }
  function normDate(v) {
    if (v == null || v === '') return '';
    if (typeof v === 'number' && v > 0) return XLSXLite.serialToISO(v);
    const s = String(v).trim();
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    if (/^\d+(\.\d+)?$/.test(s)) return XLSXLite.serialToISO(parseFloat(s));
    return '';
  }
  function plural(n, one, few, many) {
    const a = Math.abs(n);
    if (a === 1) return one;
    const d = a % 10, h = a % 100;
    return d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
  }

  // ======================= Model =======================
  function newScenario(name = 'Nowy wariant') {
    return {
      id: uid(), name, weddingDate: '', budget: 100000, reservePct: 5, giftPerAdult: 0,
      adults: 80, children: 0, childPct: 50, staff: 4,
      categoryBudgets: {}, vendors: [],
    };
  }
  function newVendor(p = {}) {
    return {
      id: uid(), selected: true, category: 'Inne', name: '', pricing: 'fixed', price: 0, qty: 1,
      paid: 0, dueDate: '', status: 'Oferta', contact: '', notes: '', ...p,
    };
  }
  function demoScenario() {
    const s = newScenario('Wariant A — przykład');
    Object.assign(s, { budget: 120000, reservePct: 5, giftPerAdult: 350, adults: 96, children: 8, childPct: 50, staff: 6 });
    const y = new Date().getFullYear() + 1;
    s.weddingDate = `${y}-08-22`;
    const v = (o) => s.vendors.push(newVendor(o));
    v({ category: 'Sala i catering', name: 'Dworek pod Lipami', pricing: 'perPlate', price: 380, paid: 5000, dueDate: `${y}-02-15`, status: 'Umowa podpisana', notes: 'Menu + tort w cenie talerzyka? Dopytać o poprawiny.' });
    v({ category: 'Sala i catering', name: 'Hotel Riverside', pricing: 'perPlate', price: 420, selected: false, notes: 'Alternatywa — większa sala, nocleg dla gości taniej.' });
    v({ category: 'Alkohol i napoje', name: 'Hurtownia (wódka, wino, napoje)', pricing: 'perAdult', price: 75 });
    v({ category: 'Muzyka (DJ / zespół)', name: 'Zespół Kwadrans', pricing: 'fixed', price: 9500, paid: 1500, dueDate: `${y}-05-01`, status: 'Zarezerwowany' });
    v({ category: 'Muzyka (DJ / zespół)', name: 'DJ Marek', pricing: 'perHour', price: 600, qty: 10, selected: false });
    v({ category: 'Foto i wideo', name: 'Studio Kadr — foto + film', pricing: 'fixed', price: 11000, paid: 2000, dueDate: `${y}-06-30`, status: 'Umowa podpisana' });
    v({ category: 'Strój Panny Młodej', name: 'Suknia + dodatki', pricing: 'fixed', price: 6500 });
    v({ category: 'Strój Pana Młodego', name: 'Garnitur szyty na miarę', pricing: 'fixed', price: 3000 });
    v({ category: 'Obrączki', name: 'Pracownia złotnicza', pricing: 'fixed', price: 3800 });
    v({ category: 'Dekoracje i kwiaty', name: 'Florystka — sala + kościół', pricing: 'fixed', price: 5500 });
    v({ category: 'Tort i słodki stół', name: 'Cukiernia', pricing: 'perGuest', price: 25 });
    v({ category: 'Zaproszenia i papeteria', name: 'Zaproszenia, winietki, plan stołów', pricing: 'perUnit', price: 9, qty: 60 });
    v({ category: 'Transport', name: 'Auto do ślubu + bus dla gości', pricing: 'fixed', price: 2200 });
    v({ category: 'Podziękowania dla gości', name: 'Miody w słoiczkach', pricing: 'perGuest', price: 14 });
    v({ category: 'Ceremonia (kościół / USC)', name: 'Ofiara / opłata + oprawa muzyczna', pricing: 'fixed', price: 1500 });
    v({ category: 'Uroda (makijaż, fryzura)', name: 'Makijaż i fryzura + próba', pricing: 'fixed', price: 1400 });
    autoSplit(s);
    return s;
  }

  function sanitizeScenario(s) {
    const d = newScenario();
    const out = { ...d, ...s };
    out.id = s.id || uid();
    out.name = String(out.name || 'Wariant').slice(0, 60);
    ['budget', 'reservePct', 'giftPerAdult', 'adults', 'children', 'childPct', 'staff'].forEach((k) => { out[k] = Math.max(0, num(out[k], d[k])); });
    out.childPct = clamp(out.childPct, 0, 100);
    out.reservePct = clamp(out.reservePct, 0, 100);
    out.weddingDate = normDate(out.weddingDate);
    out.categoryBudgets = {};
    Object.entries(s.categoryBudgets || {}).forEach(([k, v]) => { const n = num(v, NaN); if (k && Number.isFinite(n) && n >= 0) out.categoryBudgets[k] = n; });
    out.vendors = (Array.isArray(s.vendors) ? s.vendors : []).map((v) => {
      const nv = newVendor({ ...v, id: v.id || uid() });
      nv.selected = !!nv.selected;
      nv.pricing = PRICING[nv.pricing] ? nv.pricing : 'fixed';
      nv.price = Math.max(0, num(nv.price));
      nv.qty = Math.max(0, num(nv.qty, 1));
      nv.paid = Math.max(0, num(nv.paid));
      nv.dueDate = normDate(nv.dueDate);
      nv.status = STATUSES.includes(nv.status) ? nv.status : 'Oferta';
      ['category', 'name', 'contact', 'notes'].forEach((k) => { nv[k] = String(nv[k] ?? '').trim(); });
      if (!nv.category) nv.category = 'Inne';
      return nv;
    });
    return out;
  }

  // ======================= Obliczenia =======================
  function counts(s) {
    const plates = s.adults + s.children * s.childPct / 100 + s.staff;
    return { plates, guests: s.adults + s.children, adults: s.adults, people: s.adults + s.children + s.staff };
  }
  function vendorCost(v, s, c = counts(s)) {
    switch (v.pricing) {
      case 'perPlate': return v.price * c.plates;
      case 'perGuest': return v.price * c.guests;
      case 'perAdult': return v.price * c.adults;
      case 'perHour':
      case 'perUnit': return v.price * v.qty;
      default: return v.price;
    }
  }
  function vendorCalcText(v, s, c = counts(s)) {
    const p = money2(v.price);
    switch (v.pricing) {
      case 'perPlate': return `${p} × ${fmtNum.format(c.plates)} talerzyków`;
      case 'perGuest': return `${p} × ${c.guests} ${plural(c.guests, 'gość', 'gości', 'gości')}`;
      case 'perAdult': return `${p} × ${c.adults} ${plural(c.adults, 'dorosły', 'dorosłych', 'dorosłych')}`;
      case 'perHour': return `${p} × ${fmtNum.format(v.qty)} godz.`;
      case 'perUnit': return `${p} × ${fmtNum.format(v.qty)} szt.`;
      default: return 'kwota stała';
    }
  }

  function totals(s) {
    const c = counts(s);
    let vendors = 0, paid = 0, toPay = 0;
    const cats = {};
    for (const v of s.vendors) {
      const cost = vendorCost(v, s, c);
      const cat = cats[v.category] || (cats[v.category] = { planned: 0, paid: 0, offers: 0, selectedCount: 0 });
      cat.offers++;
      if (!v.selected) continue;
      cat.selectedCount++;
      cat.planned += cost;
      cat.paid += v.paid;
      vendors += cost;
      paid += v.paid;
      toPay += Math.max(0, cost - v.paid);
    }
    for (const k of Object.keys(s.categoryBudgets)) if (!cats[k]) cats[k] = { planned: 0, paid: 0, offers: 0, selectedCount: 0 };
    const reserve = vendors * s.reservePct / 100;
    const planned = vendors + reserve;
    const gifts = s.giftPerAdult * s.adults;
    // koszt krańcowy jednego dodatkowego dorosłego gościa
    let marginal = 0;
    for (const v of s.vendors) if (v.selected && ['perPlate', 'perGuest', 'perAdult'].includes(v.pricing)) marginal += v.price;
    marginal *= 1 + s.reservePct / 100;
    const fixedPart = planned - marginal * s.adults; // część niezależna od liczby dorosłych
    const catBudgetSum = Object.values(s.categoryBudgets).reduce((a, b) => a + b, 0);
    return {
      c, vendors, reserve, planned, paid, toPay, gifts, cats, marginal, fixedPart, catBudgetSum,
      left: s.budget - planned,
      perGuest: c.guests ? planned / c.guests : 0,
      net: planned - gifts,
      usage: s.budget ? planned / s.budget : 0,
    };
  }

  function allCategories(s) {
    const set = new Set(DEFAULT_CATEGORIES.map((c) => c[0]));
    s.vendors.forEach((v) => set.add(v.category));
    Object.keys(s.categoryBudgets).forEach((k) => set.add(k));
    return Array.from(set);
  }
  function categoryOrder(s) {
    const order = DEFAULT_CATEGORIES.map((c) => c[0]);
    return (a, b) => {
      const ia = order.indexOf(a), ib = order.indexOf(b);
      if (ia === -1 && ib === -1) return a.localeCompare(b, 'pl');
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    };
  }

  function autoSplit(s) {
    const pool = s.budget / (1 + s.reservePct / 100);
    const used = new Set(s.vendors.map((v) => v.category));
    // kategorie domyślne + własne kategorie, które mają kontrahentów (z udziałem "Inne" jako bazą)
    const shares = {};
    DEFAULT_CATEGORIES.forEach(([k, p]) => { shares[k] = p; });
    used.forEach((k) => { if (!(k in shares)) shares[k] = 1.5; });
    const sum = Object.values(shares).reduce((a, b) => a + b, 0);
    s.categoryBudgets = {};
    Object.entries(shares).forEach(([k, p]) => { if (p > 0) s.categoryBudgets[k] = Math.round(pool * p / sum / 100) * 100; });
  }

  // ======================= Stan i zapis =======================
  let state = load();
  let ui = { tab: 'summary', vendorFilter: 'all', vendorSearch: '', editingVendorId: null };

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.scenarios) && parsed.scenarios.length) {
          parsed.scenarios = parsed.scenarios.map(sanitizeScenario);
          if (!parsed.scenarios.some((s) => s.id === parsed.activeId)) parsed.activeId = parsed.scenarios[0].id;
          return parsed;
        }
      }
    } catch (e) { console.warn('Nie udało się odczytać zapisanych danych', e); }
    const s = demoScenario();
    return { version: FORMAT_VERSION, activeId: s.id, scenarios: [s] };
  }
  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
      catch (e) { toast('Nie udało się zapisać danych w przeglądarce. Zrób eksport do Excel, aby nie stracić zmian.', true); }
    }, 150);
  }
  const cur = () => state.scenarios.find((s) => s.id === state.activeId) || state.scenarios[0];
  function commit(full = true) { save(); full ? renderAll() : renderOutputs(); }

  // ======================= Render =======================
  function renderAll() {
    renderScenarioSelect();
    renderSettingsForm();
    renderCategoryBudgetTable();
    renderOutputs();
  }
  function renderOutputs() {
    const s = cur();
    const t = totals(s);
    renderCountdown(s);
    renderKpis(s, t);
    renderMeter(s, t);
    renderCategoryBars(s, t);
    renderGuestImpact(s, t);
    renderUpcoming(s, t);
    renderGuestSummary(s, t);
    updateCategoryBudgetOutputs(s, t);
    renderVendors(s, t);
    renderPayments(s, t);
    renderCompare();
    renderCategoryDatalist(s);
  }

  function renderScenarioSelect() {
    const sel = $('#scenarioSelect');
    sel.innerHTML = state.scenarios.map((s) => `<option value="${esc(s.id)}"${s.id === state.activeId ? ' selected' : ''}>${esc(s.name)}</option>`).join('');
    $('[data-action="scenario-delete"]').disabled = state.scenarios.length < 2;
  }

  function renderCountdown(s) {
    const el = $('#countdown');
    if (!s.weddingDate) { el.textContent = 'Ustaw datę ślubu w zakładce „Goście i budżet”'; return; }
    const d = daysBetween(todayISO(), s.weddingDate);
    el.textContent = d > 0 ? `${fmtDate(s.weddingDate)} · za ${d} ${plural(d, 'dzień', 'dni', 'dni')}` : d === 0 ? 'Dziś ślub! 🎉' : `${fmtDate(s.weddingDate)} · ${-d} dni temu`;
  }

  function kpi(label, value, sub = '', cls = '') {
    return `<div class="kpi ${cls}"><div class="label">${label}</div><div class="value">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
  }
  function renderKpis(s, t) {
    const over = t.left < 0;
    $('#kpis').innerHTML = [
      kpi('Budżet', money(s.budget), `${s.reservePct}% rezerwy w planie`, 'accent'),
      kpi('Planowany koszt', money(t.planned), `kontrahenci ${money(t.vendors)} + rezerwa ${money(t.reserve)}`),
      kpi(over ? 'Przekroczenie' : 'Zostaje w budżecie', money(Math.abs(t.left)), s.budget ? `${fmtNum.format(t.usage * 100)}% budżetu` : '', over ? 'bad' : 'good'),
      kpi('Koszt na gościa', money(t.perGuest), `${t.c.guests} ${plural(t.c.guests, 'gość', 'gości', 'gości')} (bez obsługi)`),
      kpi('Zapłacono', money(t.paid), `do zapłaty ${money(t.toPay)}`),
      s.giftPerAdult > 0 ? kpi('Koszt netto (szac.)', money(t.net), `po kopertach ≈ ${money(t.gifts)}`) : '',
    ].join('');
  }

  function renderMeter(s, t) {
    const base = Math.max(s.budget, t.planned, 1);
    const pct = (x) => `${clamp(x / base * 100, 0, 100)}%`;
    const unpaidVendors = Math.max(0, t.vendors - t.paid);
    const overBy = Math.max(0, t.planned - s.budget);
    // rysujemy: zapłacono | pozostali kontrahenci | rezerwa ; przekroczenie zaznaczamy pasami od linii budżetu
    const budgetLine = s.budget && overBy > 0 ? `<i style="position:absolute;left:${pct(s.budget)};top:-4px;bottom:-4px;width:2px;background:var(--text)"></i>` : '';
    $('#budgetMeter').innerHTML = `
      <div class="meter-head"><h2 style="margin:0">Wykorzystanie budżetu</h2>
        <span class="${overBy ? 'neg' : 'muted'}">${overBy ? `przekroczono o <b>${money(overBy)}</b>` : `wolne: <b>${money(t.left)}</b>`}</span></div>
      <div class="meter" role="img" aria-label="Wykorzystanie budżetu ${Math.round(t.usage * 100)}%">
        <span class="m-paid" style="width:${pct(Math.min(t.paid, t.vendors))}"></span>
        <span class="m-vendors" style="width:${pct(unpaidVendors)}"></span>
        <span class="m-reserve" style="width:${pct(t.reserve)}"></span>
        ${budgetLine}
      </div>
      <div class="meter-legend">
        <span><i class="sw sw-paid"></i>zapłacono ${money(t.paid)}</span>
        <span><i class="sw sw-vendors"></i>do zapłaty ${money(unpaidVendors)}</span>
        <span><i class="sw sw-reserve"></i>rezerwa ${money(t.reserve)}</span>
        ${overBy ? '<span><i class="sw" style="background:var(--text)"></i>linia budżetu</span>' : ''}
      </div>`;
  }

  function renderCategoryBars(s, t) {
    const rows = Object.entries(t.cats)
      .map(([k, c]) => ({ k, ...c, budget: s.categoryBudgets[k] }))
      .filter((r) => r.planned > 0 || r.budget > 0);
    if (!rows.length) { $('#categoryBars').innerHTML = '<div class="empty">Dodaj kontrahentów, aby zobaczyć podział kosztów.</div>'; return; }
    rows.sort((a, b) => Math.max(b.planned, b.budget || 0) - Math.max(a.planned, a.budget || 0));
    const max = Math.max(...rows.map((r) => Math.max(r.planned, r.budget || 0)), 1);
    $('#categoryBars').innerHTML = rows.map((r) => {
      const over = r.budget != null && r.planned > r.budget;
      const diff = r.budget != null ? r.budget - r.planned : null;
      return `<div class="cat-row" title="${esc(r.k)}">
        <div class="cat-name">${esc(r.k)}${r.offers > r.selectedCount ? ` <span class="badge">${r.offers - r.selectedCount} alt.</span>` : ''}</div>
        <div class="cat-val">${money(r.planned)}${diff != null ? ` <small class="${diff < 0 ? 'neg' : ''}">/ ${money(r.budget)}</small>` : ''}</div>
        <div class="cat-bar"><span class="${over ? 'over' : ''}" style="width:${r.planned / max * 100}%"></span>${r.budget != null ? `<i style="left:calc(${r.budget / max * 100}% - 1px)"></i>` : ''}</div>
      </div>`;
    }).join('');
  }

  function renderGuestImpact(s, t) {
    const el = $('#guestImpact');
    const room = t.marginal > 0 ? Math.floor(t.left / t.marginal) : null;
    const maxAdults = room != null ? s.adults + room : null;
    const steps = [-30, -20, -10, 0, 10, 20, 30].filter((d) => s.adults + d >= 0);
    const vals = steps.map((d) => ({ d, a: s.adults + d, p: t.fixedPart + t.marginal * (s.adults + d) }));
    const maxV = Math.max(...vals.map((v) => v.p), s.budget, 1);
    el.innerHTML = `
      <div class="impact-facts">
        <div><b>${money(t.marginal)}</b><span>kosztuje każdy dodatkowy dorosły gość (z rezerwą)</span></div>
        <div><b>${maxAdults == null ? '—' : maxAdults < 0 ? 'brak' : maxAdults}</b><span>${maxAdults == null ? 'brak kosztów zależnych od liczby gości' : 'maks. dorosłych gości mieszczących się w budżecie'}</span></div>
      </div>
      ${vals.map((v) => `<div class="sim-row ${v.d === 0 ? 'cur' : ''} ${v.p > s.budget ? 'over' : ''}">
          <span>${v.a} dor.${v.d ? ` <small class="muted">(${v.d > 0 ? '+' : ''}${v.d})</small>` : ''}</span>
          <div class="bar"><span style="width:${v.p / maxV * 100}%"></span>${s.budget ? `<i class="sim-budget-line" style="left:${s.budget / maxV * 100}%"></i>` : ''}</div>
          <span class="r">${money(v.p)}</span></div>`).join('')}
      <p class="muted small" style="margin:.5rem 0 0">Czarna linia = budżet. Symulacja zmienia tylko liczbę dorosłych gości.</p>`;
  }

  function paymentRows(s) {
    const c = counts(s);
    return s.vendors.filter((v) => v.selected).map((v) => ({ v, cost: vendorCost(v, s, c), rest: Math.max(0, vendorCost(v, s, c) - v.paid) }))
      .filter((r) => r.rest > 0.005)
      .sort((a, b) => (a.v.dueDate || '9999') .localeCompare(b.v.dueDate || '9999') || b.rest - a.rest);
  }
  function dueBadge(iso) {
    if (!iso) return '<span class="badge">brak terminu</span>';
    const d = daysBetween(todayISO(), iso);
    if (d < 0) return `<span class="badge overdue">po terminie ${-d} d.</span>`;
    if (d <= 30) return `<span class="badge soon">za ${d} d.</span>`;
    return `<span class="badge">${fmtDate(iso)}</span>`;
  }
  function renderUpcoming(s) {
    const rows = paymentRows(s).slice(0, 5);
    $('#upcomingPayments').innerHTML = rows.length ? `<ul class="pay-list">${rows.map((r) => `
      <li><div>${esc(r.v.name || r.v.category)}<div class="d">${esc(r.v.category)} · ${r.v.dueDate ? fmtDate(r.v.dueDate) : 'bez terminu'}</div></div>
      <div class="num"><b>${money(r.rest)}</b><div>${dueBadge(r.v.dueDate)}</div></div></li>`).join('')}</ul>`
      : '<div class="empty">Wszystko opłacone albo brak wybranych kontrahentów.</div>';
  }

  // ---------- ustawienia ----------
  function renderSettingsForm() {
    const s = cur();
    $$('#settingsForm [data-field]').forEach((inp) => {
      const v = s[inp.dataset.field];
      if (document.activeElement !== inp) inp.value = v ?? '';
    });
  }
  function renderGuestSummary(s, t) {
    $('#guestSummary').innerHTML = `
      <span>Gości łącznie: <b>${t.c.guests}</b></span>
      <span>Talerzyków (przeliczeniowo): <b>${fmtNum.format(t.c.plates)}</b></span>
      <span>Osób na sali z obsługą: <b>${t.c.people}</b></span>`;
  }
  function renderCategoryBudgetTable() {
    const s = cur();
    const cats = allCategories(s).sort(categoryOrder(s));
    $('#categoryBudgetTable tbody').innerHTML = cats.map((k) => `
      <tr data-cat="${esc(k)}">
        <td>${esc(k)}</td>
        <td><input type="number" min="0" step="100" inputmode="decimal" data-cat-budget="${esc(k)}" value="${s.categoryBudgets[k] ?? ''}" placeholder="—" aria-label="Limit dla ${esc(k)}"></td>
        <td class="num" data-cat-planned></td>
        <td class="num" data-cat-diff></td>
      </tr>`).join('');
  }
  function updateCategoryBudgetOutputs(s, t) {
    $$('#categoryBudgetTable tbody tr').forEach((tr) => {
      const k = tr.dataset.cat;
      const planned = t.cats[k]?.planned || 0;
      const b = s.categoryBudgets[k];
      tr.querySelector('[data-cat-planned]').textContent = planned ? money(planned) : '—';
      const diffEl = tr.querySelector('[data-cat-diff]');
      if (b == null) { diffEl.textContent = ''; diffEl.className = 'num'; }
      else { const d = b - planned; diffEl.textContent = signedMoney(d); diffEl.className = 'num ' + (d < 0 ? 'neg' : 'pos'); }
    });
    const pool = s.budget - t.reserve;
    const left = s.budget - t.catBudgetSum;
    $('#categoryBudgetTable tfoot').innerHTML = `
      <tr><td>Suma limitów</td><td class="num">${money(t.catBudgetSum)}</td><td class="num">${money(t.vendors)}</td><td class="num ${t.catBudgetSum - t.vendors < 0 ? 'neg' : 'pos'}">${signedMoney(t.catBudgetSum - t.vendors)}</td></tr>
      <tr><td colspan="4" class="muted small" style="font-weight:400">${t.catBudgetSum ? (left >= 0 ? `Nierozdzielone z budżetu: ${money(left)}` : `Limity przekraczają budżet o ${money(-left)}`) : `Do rozdzielenia (budżet minus rezerwa): ~${money(pool)}`}</td></tr>`;
  }
  function renderCategoryDatalist(s) {
    $('#categoryList').innerHTML = allCategories(s).sort(categoryOrder(s)).map((k) => `<option value="${esc(k)}">`).join('');
  }

  // ---------- kontrahenci ----------
  function renderVendors(s, t) {
    const q = ui.vendorSearch.trim().toLowerCase();
    const list = s.vendors.filter((v) => (ui.vendorFilter === 'all' || (ui.vendorFilter === 'selected' ? v.selected : !v.selected)) &&
      (!q || [v.name, v.category, v.contact, v.notes].join(' ').toLowerCase().includes(q)));
    const el = $('#vendorList');
    if (!s.vendors.length) { el.innerHTML = '<div class="card empty">Brak kontrahentów. Kliknij „+ Dodaj kontrahenta”.</div>'; return; }
    if (!list.length) { el.innerHTML = '<div class="card empty">Brak wyników dla wybranego filtra.</div>'; return; }
    const groups = {};
    list.forEach((v) => (groups[v.category] ||= []).push(v));
    const c = t.c;
    el.innerHTML = Object.keys(groups).sort(categoryOrder(s)).map((cat) => {
      const vs = groups[cat];
      const all = s.vendors.filter((v) => v.category === cat);
      const costs = all.map((v) => vendorCost(v, s, c));
      const minCost = all.length > 1 ? Math.min(...costs) : null;
      const b = s.categoryBudgets[cat];
      const planned = t.cats[cat]?.planned || 0;
      return `<section class="card vendor-group">
        <header><h3>${esc(cat)}</h3>
          <span class="meta">w budżecie: <b>${money(planned)}</b>${b != null ? ` z limitu ${money(b)} <span class="${b - planned < 0 ? 'neg' : 'pos'}">(${signedMoney(b - planned)})</span>` : ''}${all.length > 1 ? ` · ${all.length} ${plural(all.length, 'oferta', 'oferty', 'ofert')}` : ''}</span>
        </header>
        ${vs.sort((a, b2) => (b2.selected - a.selected) || vendorCost(a, s, c) - vendorCost(b2, s, c)).map((v) => {
          const cost = vendorCost(v, s, c);
          const rest = Math.max(0, cost - v.paid);
          return `<div class="vendor ${v.selected ? '' : 'alt'}" data-vid="${esc(v.id)}">
            <input type="checkbox" data-action="vendor-toggle" ${v.selected ? 'checked' : ''} title="${v.selected ? 'Wybrany — wliczany do budżetu' : 'Alternatywa — nie wliczana'}" aria-label="Wybrany">
            <div><div class="v-name">${esc(v.name || '(bez nazwy)')} ${minCost != null && Math.abs(cost - minCost) < 0.005 ? '<span class="badge cheapest">najtańsza</span>' : ''}</div>
              ${v.contact || v.notes ? `<div class="v-sub">${esc([v.contact, v.notes].filter(Boolean).join(' · '))}</div>` : ''}</div>
            <div class="v-calc">${vendorCalcText(v, s, c)}</div>
            <div class="v-status"><span class="badge s-${esc(v.status.split(' ')[0])}">${esc(v.status)}</span>${v.selected && rest > 0.005 && v.dueDate ? `<div style="margin-top:3px">${dueBadge(v.dueDate)}</div>` : ''}</div>
            <div class="v-cost">${money(cost)}${v.paid ? `<small>zapł. ${money(v.paid)}</small>` : ''}</div>
            <div class="v-actions">
              <button class="icon-btn" data-action="vendor-edit" title="Edytuj" aria-label="Edytuj">✎</button>
              <button class="icon-btn" data-action="vendor-copy" title="Duplikuj (np. jako alternatywę)" aria-label="Duplikuj">⧉</button>
              <button class="icon-btn" data-action="vendor-delete" title="Usuń" aria-label="Usuń">✕</button>
            </div>
          </div>`;
        }).join('')}
      </section>`;
    }).join('');
  }

  // ---------- płatności ----------
  function renderPayments(s, t) {
    const rows = paymentRows(s);
    const today = todayISO();
    const overdue = rows.filter((r) => r.v.dueDate && r.v.dueDate < today).reduce((a, r) => a + r.rest, 0);
    const in30 = rows.filter((r) => r.v.dueDate && r.v.dueDate >= today && daysBetween(today, r.v.dueDate) <= 30).reduce((a, r) => a + r.rest, 0);
    $('#paymentKpis').innerHTML = [
      kpi('Zapłacono', money(t.paid), t.vendors ? `${fmtNum.format(t.paid / t.vendors * 100)}% kosztów kontrahentów` : ''),
      kpi('Pozostało do zapłaty', money(t.toPay), `${rows.length} ${plural(rows.length, 'pozycja', 'pozycje', 'pozycji')}`),
      kpi('Po terminie', money(overdue), '', overdue ? 'bad' : ''),
      kpi('W ciągu 30 dni', money(in30)),
    ].join('');
    $('#paymentsTable').innerHTML = rows.length ? `
      <thead><tr><th>Termin</th><th>Kontrahent</th><th>Kategoria</th><th class="num">Koszt</th><th class="num">Zapłacono</th><th class="num">Pozostało</th><th></th></tr></thead>
      <tbody>${rows.map((r) => `<tr data-vid="${esc(r.v.id)}">
        <td>${r.v.dueDate ? fmtDate(r.v.dueDate) : '—'}<br>${dueBadge(r.v.dueDate)}</td>
        <td><b>${esc(r.v.name || '(bez nazwy)')}</b><br><span class="muted small">${esc(r.v.status)}</span></td>
        <td>${esc(r.v.category)}</td>
        <td class="num">${money2(r.cost)}</td>
        <td class="num">${money2(r.v.paid)}</td>
        <td class="num"><b>${money2(r.rest)}</b></td>
        <td class="num"><button class="btn small" data-action="vendor-payfull" title="Ustaw zapłacono = koszt i status Opłacony">Opłacone</button>
          <button class="icon-btn" data-action="vendor-edit" title="Edytuj">✎</button></td>
      </tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="3">Razem</td><td class="num">${money2(rows.reduce((a, r) => a + r.cost, 0))}</td><td class="num">${money2(rows.reduce((a, r) => a + r.v.paid, 0))}</td><td class="num">${money2(t.toPay)}</td><td></td></tr></tfoot>`
      : '<tbody><tr><td class="empty">Brak zaległych ani przyszłych płatności 🎉</td></tr></tbody>';
  }

  // ---------- porównanie ----------
  function renderCompare() {
    const sc = state.scenarios.map((s) => ({ s, t: totals(s) }));
    const metrics = [
      ['Budżet', (x) => x.s.budget, money, null],
      ['Dorośli / dzieci', (x) => `${x.s.adults} / ${x.s.children}`, (v) => v, null],
      ['Talerzyki (przelicz.)', (x) => x.t.c.plates, (v) => fmtNum.format(v), null],
      ['Kontrahenci (wybrani)', (x) => x.t.vendors, money, 'min'],
      ['Rezerwa', (x) => x.t.reserve, money, null],
      ['Planowany koszt', (x) => x.t.planned, money, 'min'],
      ['Zostaje w budżecie', (x) => x.t.left, signedMoney, 'max'],
      ['Koszt na gościa', (x) => x.t.perGuest, money, 'min'],
      ['Dodatkowy dorosły gość', (x) => x.t.marginal, money, null],
      ['Zapłacono', (x) => x.t.paid, money, null],
      ['Koszt netto (po kopertach)', (x) => x.t.net, money, 'min'],
    ];
    const head = `<thead><tr><th></th>${sc.map((x) => `<th class="${x.s.id === state.activeId ? 'active' : ''}"><button class="link" data-switch="${esc(x.s.id)}">${esc(x.s.name)}</button></th>`).join('')}</tr></thead>`;
    const body = metrics.map(([label, get, fmt, best]) => {
      const vals = sc.map(get);
      let bestVal = null;
      if (best && sc.length > 1) bestVal = best === 'min' ? Math.min(...vals) : Math.max(...vals);
      return `<tr><td>${label}</td>${vals.map((v) => `<td class="${bestVal != null && v === bestVal ? 'best' : ''}">${fmt(v)}</td>`).join('')}</tr>`;
    }).join('');
    // kategorie
    const cats = new Set();
    sc.forEach((x) => Object.entries(x.t.cats).forEach(([k, c]) => { if (c.planned) cats.add(k); }));
    const catRows = Array.from(cats).sort(categoryOrder(cur())).map((k) => `<tr><td>↳ ${esc(k)}</td>${sc.map((x) => `<td>${x.t.cats[k]?.planned ? money(x.t.cats[k].planned) : '—'}</td>`).join('')}</tr>`).join('');
    $('#compareTable').innerHTML = head + `<tbody>${body}${catRows ? `<tr><td colspan="${sc.length + 1}" style="padding-top:18px"><b style="color:var(--text)">Koszty wg kategorii</b></td></tr>${catRows}` : ''}</tbody>`;
  }

  // ======================= Dialogi =======================
  function toast(msg, isError = false) {
    const el = $('#toast');
    el.textContent = msg;
    el.className = 'show' + (isError ? ' error' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.className = ''; }, isError ? 6000 : 3000);
  }
  function ask({ title, message = '', input = null, buttons }) {
    return new Promise((resolve) => {
      const dlg = $('#askDialog');
      $('#askTitle').textContent = title;
      $('#askMessage').textContent = message;
      const inp = $('#askInput');
      inp.hidden = input == null;
      if (input != null) inp.value = input;
      $('#askButtons').innerHTML = buttons.map((b, i) => `<button class="btn ${b.cls || ''}" value="${i}">${esc(b.label)}</button>`).join('');
      dlg.returnValue = '';
      const onClose = () => {
        dlg.removeEventListener('close', onClose);
        const idx = parseInt(dlg.returnValue, 10);
        const b = Number.isInteger(idx) ? buttons[idx] : null;
        resolve(b ? { value: b.value, text: inp.value.trim() } : { value: null });
      };
      dlg.addEventListener('close', onClose);
      dlg.showModal();
      if (input != null) { inp.focus(); inp.select(); }
    });
  }

  // ---------- dialog kontrahenta ----------
  const vForm = $('#vendorForm');
  vForm.pricing.innerHTML = Object.entries(PRICING).map(([k, p]) => `<option value="${k}">${p.label}${p.hint ? ` (${p.hint})` : ''}</option>`).join('');
  vForm.status.innerHTML = STATUSES.map((s) => `<option>${s}</option>`).join('');

  function openVendorDialog(v, isNew) {
    ui.editingVendorId = isNew ? null : v.id;
    ui.draftVendor = { ...v };
    $('#vendorDialogTitle').textContent = isNew ? 'Nowy kontrahent' : 'Edytuj kontrahenta';
    ['category', 'name', 'pricing', 'price', 'qty', 'paid', 'dueDate', 'status', 'contact', 'notes'].forEach((k) => { vForm[k].value = v[k] ?? ''; });
    vForm.selected.checked = !!v.selected;
    updateVendorPreview();
    $('#vendorDialog').returnValue = '';
    $('#vendorDialog').showModal();
    (isNew ? vForm.category : vForm.name).focus();
  }
  function readVendorForm() {
    return {
      category: vForm.category.value.trim() || 'Inne',
      name: vForm.name.value.trim(),
      pricing: vForm.pricing.value,
      price: Math.max(0, num(vForm.price.value)),
      qty: Math.max(0, num(vForm.qty.value, 1)),
      paid: Math.max(0, num(vForm.paid.value)),
      dueDate: vForm.dueDate.value,
      status: vForm.status.value,
      selected: vForm.selected.checked,
      contact: vForm.contact.value.trim(),
      notes: vForm.notes.value.trim(),
    };
  }
  function updateVendorPreview() {
    const p = PRICING[vForm.pricing.value];
    $('#qtyLabel').hidden = !p.qty;
    $('#qtyLabel').firstChild.textContent = p.qtyLabel || 'Ilość';
    const d = { ...ui.draftVendor, ...readVendorForm() };
    const s = cur();
    $('#costPreview').innerHTML = `Koszt: ${money2(vendorCost(d, s))}<small>${vendorCalcText(d, s)}</small>`;
  }
  vForm.addEventListener('input', updateVendorPreview);
  $('#vendorDialog').addEventListener('close', () => {
    if ($('#vendorDialog').returnValue !== 'save') return;
    const s = cur();
    const data = readVendorForm();
    if (ui.editingVendorId) {
      const v = s.vendors.find((x) => x.id === ui.editingVendorId);
      if (v) Object.assign(v, data);
    } else {
      s.vendors.push(newVendor(data));
    }
    if (data.status === 'Opłacony' && data.paid === 0) toast('Status „Opłacony”, ale kwota zapłacona = 0 zł — sprawdź.');
    commit();
  });

  // ======================= Excel: eksport =======================
  const SETTINGS_ROWS = [
    // [klucz, etykieta, styl]
    ['name', 'Nazwa wariantu', 'input'],
    ['weddingDate', 'Data ślubu', 'date'],
    ['budget', 'Budżet całkowity (zł)', 'moneyInput'],
    ['reservePct', 'Rezerwa na nieprzewidziane (%)', 'input'],
    ['adults', 'Dorośli goście', 'input'],
    ['children', 'Dzieci', 'input'],
    ['childPct', 'Dziecko płatne jako (% ceny talerzyka)', 'input'],
    ['staff', 'Obsługa jedząca na sali', 'input'],
    ['giftPerAdult', 'Średnia koperta na dorosłego gościa (zł)', 'moneyInput'],
  ];
  const VENDOR_COLS = [
    ['selected', 'Wybrany (TAK/NIE)', 12],
    ['category', 'Kategoria', 26],
    ['name', 'Nazwa', 30],
    ['pricing', 'Rozliczenie', 15],
    ['price', 'Cena jednostkowa', 16],
    ['qty', 'Ilość (godz./szt.)', 14],
    ['cost', 'Koszt', 15],
    ['paid', 'Zapłacono', 14],
    ['rest', 'Pozostało', 14],
    ['dueDate', 'Termin płatności', 15],
    ['status', 'Status', 17],
    ['contact', 'Kontakt', 26],
    ['notes', 'Notatki', 40],
  ];

  function buildWorkbook(s) {
    const t = totals(s);
    const X = XLSXLite;
    // --- Ustawienia
    const setRows = [[{ v: 'Ustawienia wariantu', s: 'title' }], [{ v: 'Parametr', s: 'header' }, { v: 'Wartość', s: 'header' }, { v: 'Opis', s: 'header' }]];
    const ref = {};
    SETTINGS_ROWS.forEach(([k, label, style]) => {
      setRows.push([label, { v: k === 'weddingDate' ? (s.weddingDate ? isoToDate(s.weddingDate) : '') : s[k], s: style }, '']);
      ref[k] = `Ustawienia!$B$${setRows.length}`;
    });
    setRows.push([]);
    setRows.push([{ v: 'Wyliczane (nie edytuj)', s: 'bold' }]);
    const rA = ref.adults, rC = ref.children, rP = ref.childPct, rS = ref.staff;
    setRows.push(['Talerzyki (przeliczeniowo)', { v: round2(t.c.plates), f: `${rA}+${rC}*${rP}/100+${rS}`, s: 'int' }, 'dorośli + dzieci × % + obsługa']);
    ref.plates = `Ustawienia!$B$${setRows.length}`;
    setRows.push(['Goście (osoby)', { v: t.c.guests, f: `${rA}+${rC}` }, 'dorośli + dzieci']);
    ref.guests = `Ustawienia!$B$${setRows.length}`;
    setRows.push([]);
    setRows.push([{ v: 'Możesz edytować żółte pola oraz arkusze „Kontrahenci” i „Budżety kategorii”, a potem wczytać plik z powrotem w aplikacji.', s: 'muted' }]);
    // fix: opisy
    setRows.forEach((r) => { if (r[0] === 'Rezerwa na nieprzewidziane (%)') r[2] = 'doliczana do kosztów kontrahentów'; });

    // --- Kontrahenci
    const n = s.vendors.length;
    const vRows = [VENDOR_COLS.map(([, h]) => ({ v: h, s: 'header' }))];
    const c = t.c;
    s.vendors.slice().sort((a, b) => categoryOrder(s)(a.category, b.category) || (b.selected - a.selected)).forEach((v, i) => {
      const r = i + 2;
      const cost = vendorCost(v, s, c);
      const L = PRICING;
      const costF = `IF(D${r}="${L.fixed.label}",E${r},IF(D${r}="${L.perPlate.label}",E${r}*${ref.plates},IF(D${r}="${L.perGuest.label}",E${r}*${ref.guests},IF(D${r}="${L.perAdult.label}",E${r}*${ref.adults},E${r}*F${r}))))`;
      vRows.push([
        v.selected ? 'TAK' : 'NIE', v.category, v.name, PRICING[v.pricing].label,
        { v: v.price, s: 'money' }, PRICING[v.pricing].qty ? v.qty : '',
        { v: round2(cost), f: costF, s: 'money' },
        { v: v.paid, s: 'money' },
        { v: round2(cost - v.paid), f: `G${r}-H${r}`, s: 'money' },
        v.dueDate ? { v: isoToDate(v.dueDate), s: 'date' } : '',
        v.status, v.contact, v.notes,
      ]);
    });
    // puste wiersze z gotowymi formułami — można dopisywać kontrahentów bezpośrednio w Excelu
    const EXTRA_ROWS = 40;
    for (let i = 0; i < EXTRA_ROWS; i++) {
      const r = n + 2 + i;
      const L = PRICING;
      vRows.push(['', '', '', '', { v: '', s: 'money' }, '',
        { v: 0, f: `IF(E${r}="",0,IF(D${r}="${L.fixed.label}",E${r},IF(D${r}="${L.perPlate.label}",E${r}*${ref.plates},IF(D${r}="${L.perGuest.label}",E${r}*${ref.guests},IF(D${r}="${L.perAdult.label}",E${r}*${ref.adults},E${r}*F${r})))))`, s: 'money' },
        { v: '', s: 'money' }, { v: 0, f: `G${r}-H${r}`, s: 'money' }, { v: '', s: 'date' }]);
    }
    const lastV = n + 1 + EXTRA_ROWS;
    const VR = (col) => `Kontrahenci!$${col}$2:$${col}$${lastV + 500}`; // zapas na dopisane wiersze

    // --- Budżety kategorii
    const cats = allCategories(s).filter((k) => s.categoryBudgets[k] != null || t.cats[k]?.offers).sort(categoryOrder(s));
    const cRows = [[{ v: 'Kategoria', s: 'header' }, { v: 'Limit (zł)', s: 'header' }, { v: 'Planowane', s: 'header' }, { v: 'Różnica', s: 'header' }]];
    cats.forEach((k, i) => {
      const r = i + 2;
      const planned = t.cats[k]?.planned || 0;
      const b = s.categoryBudgets[k];
      cRows.push([k, b != null ? { v: b, s: 'moneyInput' } : { v: '', s: 'moneyInput' },
        { v: round2(planned), f: `SUMIFS(${VR('G')},${VR('B')},A${r},${VR('A')},"TAK")`, s: 'money' },
        { v: b != null ? round2(b - planned) : '', f: `IF(B${r}="","",B${r}-C${r})`, s: 'money' }]);
    });
    const cl = cats.length + 1;
    cRows.push([{ v: 'Razem', s: 'bold' }, { v: t.catBudgetSum, f: `SUM(B2:B${cl})`, s: 'moneyBold' }, { v: round2(t.vendors), f: `SUM(C2:C${cl})`, s: 'moneyBold' }, { v: round2(t.catBudgetSum - t.vendors), f: `B${cl + 1}-C${cl + 1}`, s: 'moneyBold' }]);

    // --- Podsumowanie
    const sumSel = (col) => `SUMIF(${VR('A')},"TAK",${VR(col)})`;
    const P = [];
    P.push([{ v: `Budżet wesela — ${s.name}`, s: 'title' }]);
    P.push([{ v: `Wyeksportowano ${fmtDate(todayISO())}${s.weddingDate ? ` · data ślubu ${fmtDate(s.weddingDate)}` : ''}`, s: 'muted' }]);
    P.push([]);
    P.push([{ v: 'Pozycja', s: 'header' }, { v: 'Kwota', s: 'header' }]);
    const row = (label, v, f, style = 'money') => { P.push([label, { v: round2(v), f, s: style }]); return `B${P.length}`; };
    const bRef = row('Budżet całkowity', s.budget, ref.budget, 'moneyBold');
    const vRef = row('Koszt wybranych kontrahentów', t.vendors, sumSel('G'));
    const rRef = row('Rezerwa na nieprzewidziane', t.reserve, `${vRef}*${ref.reservePct}/100`);
    const pRef = row('Planowany koszt razem', t.planned, `${vRef}+${rRef}`, 'moneyBold');
    row('Zostaje w budżecie (minus = przekroczenie)', t.left, `${bRef}-${pRef}`, 'moneyBold');
    row('Koszt na gościa', t.perGuest, `IF(${ref.guests}=0,0,${pRef}/${ref.guests})`);
    row('Zapłacono', t.paid, sumSel('H'));
    row('Pozostało do zapłaty', t.vendors - t.paid, sumSel('I'));
    const gRef = row('Szacowane koperty', t.gifts, `${ref.giftPerAdult}*${ref.adults}`);
    row('Koszt netto (po kopertach)', t.net, `${pRef}-${gRef}`);
    P.push([]);
    P.push([{ v: 'Goście', s: 'header' }, { v: 'Liczba', s: 'header' }]);
    P.push(['Dorośli', { v: s.adults, f: ref.adults }]);
    P.push(['Dzieci', { v: s.children, f: ref.children }]);
    P.push(['Obsługa', { v: s.staff, f: ref.staff }]);
    P.push(['Talerzyki (przeliczeniowo)', { v: round2(t.c.plates), f: ref.plates, s: 'int' }]);

    const meta = [['app', APP_ID], ['formatVersion', FORMAT_VERSION], ['exportedAt', new Date().toISOString()], ['scenarioId', s.id]];

    return X.write([
      { name: 'Podsumowanie', rows: P, cols: [44, 18] },
      { name: 'Ustawienia', rows: setRows, cols: [42, 18, 40] },
      { name: 'Kontrahenci', rows: vRows, cols: VENDOR_COLS.map((c2) => c2[2]), freezeRows: 1, autoFilter: `A1:M${lastV}` },
      { name: 'Budżety kategorii', rows: cRows, cols: [30, 16, 16, 16], freezeRows: 1 },
      { name: '_meta', rows: meta, cols: [16, 30], hidden: true },
    ], { title: `Budżet wesela — ${s.name}` });
  }
  function isoToDate(iso) { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); }

  function slug(s) {
    return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'wariant';
  }
  function exportXlsx() {
    const s = cur();
    try {
      const blob = buildWorkbook(s);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `budzet-wesela-${slug(s.name)}-${todayISO()}.xlsx`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      toast(`Wyeksportowano „${s.name}”`);
    } catch (e) {
      console.error(e);
      toast('Eksport nie powiódł się: ' + e.message, true);
    }
  }

  // ======================= Excel: import =======================
  const norm = (x) => String(x ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/\s+/g, ' ');
  function findSheet(wb, name) {
    const k = wb.sheetNames.find((n) => norm(n) === norm(name));
    return k ? wb.sheets[k] : null;
  }
  function parseBool(v) {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0;
    const s = norm(v);
    return ['tak', 't', 'yes', 'y', 'true', 'prawda', 'x', '1', '✓', 'v'].includes(s);
  }
  function parsePricing(v) {
    const s = norm(v);
    for (const [k, p] of Object.entries(PRICING)) if (norm(p.label) === s || k.toLowerCase() === s) return k;
    if (s.includes('talerz')) return 'perPlate';
    if (s.includes('dorosl')) return 'perAdult';
    if (s.includes('gosc') || s.includes('osob')) return 'perGuest';
    if (s.includes('godz')) return 'perHour';
    if (s.includes('szt')) return 'perUnit';
    return 'fixed';
  }
  function parseStatus(v) {
    const s = norm(v);
    return STATUSES.find((x) => norm(x) === s) || STATUSES.find((x) => s && norm(x).startsWith(s.split(' ')[0])) || 'Oferta';
  }

  function scenarioFromWorkbook(wb) {
    const setSheet = findSheet(wb, 'Ustawienia');
    const venSheet = findSheet(wb, 'Kontrahenci');
    const catSheet = findSheet(wb, 'Budżety kategorii');
    if (!setSheet && !venSheet) throw new Error('W pliku brakuje arkuszy „Ustawienia” i „Kontrahenci”. Czy to plik wyeksportowany z tego narzędzia?');
    const s = newScenario('Zaimportowany wariant');
    const warnings = [];

    if (setSheet) {
      const byLabel = Object.fromEntries(SETTINGS_ROWS.map(([k, label]) => [norm(label), k]));
      setSheet.forEach((r) => {
        const k = byLabel[norm(r[0])];
        if (!k) return;
        const v = r[1];
        if (k === 'name') { if (v != null && String(v).trim()) s.name = String(v).trim(); }
        else if (k === 'weddingDate') s.weddingDate = normDate(v);
        else { const n = num(v, NaN); if (Number.isFinite(n)) s[k] = n; else if (v != null && v !== '') warnings.push(`Ustawienia: niepoprawna wartość „${v}” dla „${r[0]}”`); }
      });
    } else warnings.push('Brak arkusza „Ustawienia” — użyto wartości domyślnych.');

    if (venSheet && venSheet.length) {
      const headerIdx = venSheet.findIndex((r) => r.some((c) => norm(c) === 'kategoria') && r.some((c) => norm(c) === 'nazwa'));
      if (headerIdx < 0) warnings.push('Arkusz „Kontrahenci”: nie znaleziono nagłówków.');
      else {
        const head = venSheet[headerIdx].map(norm);
        const col = {};
        VENDOR_COLS.forEach(([k, h]) => {
          const nh = norm(h);
          let i = head.indexOf(nh);
          if (i < 0) i = head.findIndex((x) => x && (x.startsWith(nh.split(' ')[0]) && nh.split(' ')[0].length > 3));
          if (i >= 0) col[k] = i;
        });
        const get = (r, k) => (col[k] != null ? r[col[k]] : undefined);
        venSheet.slice(headerIdx + 1).forEach((r, i) => {
          const name = String(get(r, 'name') ?? '').trim();
          const cat = String(get(r, 'category') ?? '').trim();
          const price = num(get(r, 'price'), NaN);
          if (!name && !cat && !Number.isFinite(price)) return; // pusty wiersz
          const pricing = parsePricing(get(r, 'pricing'));
          let p = Number.isFinite(price) ? price : NaN;
          if (!Number.isFinite(p)) {
            // brak ceny — spróbuj kosztu (np. ktoś wpisał tylko koszt)
            const cost = num(get(r, 'cost'), NaN);
            p = Number.isFinite(cost) && pricing === 'fixed' ? cost : 0;
            if (!Number.isFinite(cost)) warnings.push(`Kontrahenci, wiersz ${headerIdx + i + 2}: brak ceny — przyjęto 0 zł`);
          }
          const selRaw = get(r, 'selected');
          s.vendors.push(newVendor({
            selected: selRaw == null || selRaw === '' ? true : parseBool(selRaw),
            category: cat || 'Inne',
            name,
            pricing,
            price: Math.max(0, p),
            qty: Math.max(0, num(get(r, 'qty'), 1)),
            paid: Math.max(0, num(get(r, 'paid'), 0)),
            dueDate: normDate(get(r, 'dueDate')),
            status: parseStatus(get(r, 'status')),
            contact: String(get(r, 'contact') ?? '').trim(),
            notes: String(get(r, 'notes') ?? '').trim(),
          }));
        });
      }
    }

    if (catSheet) {
      catSheet.slice(1).forEach((r) => {
        const k = String(r[0] ?? '').trim();
        if (!k || norm(k) === 'razem') return;
        const b = num(r[1], NaN);
        if (Number.isFinite(b)) s.categoryBudgets[k] = Math.max(0, b);
      });
    }
    return { scenario: sanitizeScenario(s), warnings };
  }

  async function importXlsx(file) {
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = await XLSXLite.read(buf);
      const { scenario, warnings } = scenarioFromWorkbook(wb);
      const existing = state.scenarios.find((x) => x.name === scenario.name);
      let mode = 'new';
      if (existing) {
        const r = await ask({
          title: 'Wariant już istnieje',
          message: `W aplikacji jest już wariant „${scenario.name}”. Co zrobić z danymi z pliku?`,
          buttons: [{ label: 'Anuluj', value: null, cls: 'ghost' }, { label: 'Dodaj jako nowy', value: 'new' }, { label: 'Zastąp istniejący', value: 'replace', cls: 'primary' }],
        });
        if (!r.value) return;
        mode = r.value;
      }
      if (mode === 'replace') {
        scenario.id = existing.id;
        state.scenarios[state.scenarios.indexOf(existing)] = scenario;
      } else {
        if (existing) scenario.name = uniqueName(scenario.name + ' (import)');
        state.scenarios.push(scenario);
      }
      state.activeId = scenario.id;
      commit();
      const msg = `Wczytano „${scenario.name}”: ${scenario.vendors.length} ${plural(scenario.vendors.length, 'kontrahent', 'kontrahentów', 'kontrahentów')}`;
      if (warnings.length) {
        console.warn(warnings);
        await ask({ title: 'Import zakończony z uwagami', message: msg + '\n\n' + warnings.slice(0, 8).join('\n') + (warnings.length > 8 ? `\n…i ${warnings.length - 8} więcej` : ''), buttons: [{ label: 'OK', value: 'ok', cls: 'primary' }] });
      } else toast(msg);
    } catch (e) {
      console.error(e);
      toast('Nie udało się wczytać pliku: ' + e.message, true);
    }
  }
  function uniqueName(base) {
    let name = base, i = 2;
    while (state.scenarios.some((s) => s.name === name)) name = `${base} ${i++}`;
    return name;
  }

  // ======================= Zdarzenia =======================
  function switchTab(tab) {
    ui.tab = tab;
    $$('.tabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    $$('.tab-panel').forEach((p) => { p.hidden = p.id !== 'tab-' + tab; });
    try { localStorage.setItem(STORAGE_KEY + '.tab', tab); } catch (e) { /* ignore */ }
    window.scrollTo({ top: 0 });
  }

  document.addEventListener('click', async (e) => {
    const tabBtn = e.target.closest('.tabs [data-tab]');
    if (tabBtn) return switchTab(tabBtn.dataset.tab);
    const go = e.target.closest('[data-goto]');
    if (go) return switchTab(go.dataset.goto);
    const sw = e.target.closest('[data-switch]');
    if (sw) { state.activeId = sw.dataset.switch; return commit(); }
    const fb = e.target.closest('#vendorFilter [data-filter]');
    if (fb) {
      ui.vendorFilter = fb.dataset.filter;
      $$('#vendorFilter [data-filter]').forEach((b) => b.setAttribute('aria-pressed', String(b === fb)));
      return renderOutputs();
    }
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const s = cur();
    const vid = btn.closest('[data-vid]')?.dataset.vid;
    const vendor = vid ? s.vendors.find((v) => v.id === vid) : null;

    switch (action) {
      case 'scenario-new': {
        const r = await ask({ title: 'Nowy wariant', message: 'Nazwa nowego, pustego wariantu:', input: uniqueName('Wariant ' + String.fromCharCode(65 + state.scenarios.length)), buttons: [{ label: 'Anuluj', value: null, cls: 'ghost' }, { label: 'Utwórz', value: 'ok', cls: 'primary' }] });
        if (r.value !== 'ok') return;
        const ns = newScenario(uniqueName(r.text || 'Nowy wariant'));
        ns.adults = s.adults; ns.children = s.children; ns.childPct = s.childPct; ns.staff = s.staff; ns.weddingDate = s.weddingDate;
        state.scenarios.push(ns); state.activeId = ns.id; commit(); switchTab('settings');
        return;
      }
      case 'scenario-duplicate': {
        const r = await ask({ title: 'Duplikuj wariant', message: 'Powstanie kopia bieżącego wariantu, którą możesz zmieniać niezależnie (np. inna liczba gości lub inna sala).', input: uniqueName(s.name + ' — kopia'), buttons: [{ label: 'Anuluj', value: null, cls: 'ghost' }, { label: 'Duplikuj', value: 'ok', cls: 'primary' }] });
        if (r.value !== 'ok') return;
        const copy = sanitizeScenario(JSON.parse(JSON.stringify(s)));
        copy.id = uid(); copy.name = uniqueName(r.text || s.name + ' — kopia');
        copy.vendors.forEach((v) => { v.id = uid(); });
        state.scenarios.push(copy); state.activeId = copy.id; commit(); toast('Utworzono kopię wariantu');
        return;
      }
      case 'scenario-rename': {
        const r = await ask({ title: 'Zmień nazwę', input: s.name, buttons: [{ label: 'Anuluj', value: null, cls: 'ghost' }, { label: 'Zapisz', value: 'ok', cls: 'primary' }] });
        if (r.value === 'ok' && r.text) { s.name = r.text.slice(0, 60); commit(); }
        return;
      }
      case 'scenario-delete': {
        if (state.scenarios.length < 2) return;
        const r = await ask({ title: 'Usunąć wariant?', message: `Wariant „${s.name}” zostanie trwale usunięty z tej przeglądarki. Jeśli chcesz go zachować, najpierw zrób eksport do Excel.`, buttons: [{ label: 'Anuluj', value: null, cls: 'ghost' }, { label: 'Usuń', value: 'ok', cls: 'primary' }] });
        if (r.value !== 'ok') return;
        state.scenarios = state.scenarios.filter((x) => x.id !== s.id);
        state.activeId = state.scenarios[0].id; commit();
        return;
      }
      case 'export-xlsx': return exportXlsx();
      case 'import-xlsx': $('#importFile').value = ''; return $('#importFile').click();
      case 'vendor-add': {
        const cat = ui.vendorSearch && allCategories(s).find((k) => k.toLowerCase() === ui.vendorSearch.toLowerCase());
        return openVendorDialog(newVendor({ category: cat || '' }), true);
      }
      case 'vendor-edit': return vendor && openVendorDialog(vendor, false);
      case 'vendor-copy': {
        if (!vendor) return;
        const idx = s.vendors.indexOf(vendor);
        const copy = { ...vendor, id: uid(), name: vendor.name + ' (kopia)', selected: false, paid: 0, status: 'Oferta', dueDate: '' };
        s.vendors.splice(idx + 1, 0, copy);
        commit(); toast('Dodano kopię jako alternatywę');
        return;
      }
      case 'vendor-delete': {
        if (!vendor) return;
        const r = await ask({ title: 'Usunąć kontrahenta?', message: `„${vendor.name || vendor.category}” zostanie usunięty z wariantu „${s.name}”.`, buttons: [{ label: 'Anuluj', value: null, cls: 'ghost' }, { label: 'Usuń', value: 'ok', cls: 'primary' }] });
        if (r.value !== 'ok') return;
        s.vendors = s.vendors.filter((v) => v !== vendor); commit();
        return;
      }
      case 'vendor-payfull': {
        if (!vendor) return;
        vendor.paid = round2(vendorCost(vendor, s)); vendor.status = 'Opłacony'; commit(); toast('Oznaczono jako opłacone');
        return;
      }
      case 'cat-autosplit': {
        if (Object.keys(s.categoryBudgets).length) {
          const r = await ask({ title: 'Rozdzielić budżet?', message: `Limity kategorii zostaną nadpisane typowym podziałem kwoty ${money(s.budget / (1 + s.reservePct / 100))} (budżet minus rezerwa).`, buttons: [{ label: 'Anuluj', value: null, cls: 'ghost' }, { label: 'Rozdziel', value: 'ok', cls: 'primary' }] });
          if (r.value !== 'ok') return;
        }
        autoSplit(s); commit(); return;
      }
      case 'cat-clear': s.categoryBudgets = {}; commit(); return;
      case 'reset-all': {
        const r = await ask({ title: 'Wyczyścić wszystkie dane?', message: 'Wszystkie warianty zostaną usunięte z tej przeglądarki i zastąpione przykładem. Tej operacji nie można cofnąć.', buttons: [{ label: 'Anuluj', value: null, cls: 'ghost' }, { label: 'Wyczyść', value: 'ok', cls: 'primary' }] });
        if (r.value !== 'ok') return;
        const d = demoScenario();
        state = { version: FORMAT_VERSION, activeId: d.id, scenarios: [d] };
        commit(); switchTab('summary');
        return;
      }
    }
  });

  document.addEventListener('change', (e) => {
    if (e.target.matches('[data-action="vendor-toggle"]')) {
      const vid = e.target.closest('[data-vid]').dataset.vid;
      const v = cur().vendors.find((x) => x.id === vid);
      if (v) { v.selected = e.target.checked; commit(false); }
    }
  });

  $('#scenarioSelect').addEventListener('change', (e) => { state.activeId = e.target.value; commit(); });
  $('#importFile').addEventListener('change', (e) => importXlsx(e.target.files[0]));
  $('#vendorSearch').addEventListener('input', (e) => { ui.vendorSearch = e.target.value; renderOutputs(); });

  $('#settingsForm').addEventListener('input', (e) => {
    const f = e.target.dataset.field;
    if (!f) return;
    const s = cur();
    if (f === 'name') { s.name = e.target.value.slice(0, 60) || 'Wariant'; renderScenarioSelect(); }
    else if (f === 'weddingDate') s.weddingDate = e.target.value;
    else {
      const n = num(e.target.value, NaN);
      if (!Number.isFinite(n)) return;
      s[f] = Math.max(0, n);
      if (f === 'childPct' || f === 'reservePct') s[f] = clamp(s[f], 0, 100);
    }
    commit(false);
  });
  $('#settingsForm').addEventListener('focusout', () => renderSettingsForm());

  $('#categoryBudgetTable').addEventListener('input', (e) => {
    const k = e.target.dataset.catBudget;
    if (k == null) return;
    const s = cur();
    const raw = e.target.value.trim();
    if (raw === '') delete s.categoryBudgets[k];
    else { const n = num(raw, NaN); if (!Number.isFinite(n)) return; s.categoryBudgets[k] = Math.max(0, n); }
    commit(false);
  });
  $('#addCategoryForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#newCategoryName').value.trim();
    if (!name) return;
    const s = cur();
    if (!(name in s.categoryBudgets)) s.categoryBudgets[name] = 0;
    $('#newCategoryName').value = '';
    commit();
  });

  // drag & drop pliku Excel na stronę
  document.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    e.preventDefault();
    if (/\.xlsx$/i.test(f.name)) importXlsx(f); else toast('Obsługiwane są tylko pliki .xlsx', true);
  });

  // synchronizacja między kartami przeglądarki
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY || !e.newValue) return;
    try { const p = JSON.parse(e.newValue); p.scenarios = p.scenarios.map(sanitizeScenario); state = p; renderAll(); } catch (err) { /* ignore */ }
  });

  // ======================= Start =======================
  renderAll();
  let startTab = 'summary';
  try { startTab = localStorage.getItem(STORAGE_KEY + '.tab') || 'summary'; } catch (e) { /* ignore */ }
  switchTab($(`.tabs [data-tab="${startTab}"]`) ? startTab : 'summary');
  save();

  // do testów / konsoli
  window.BudzetWesela = { get state() { return state; }, totals, buildWorkbook, scenarioFromWorkbook, importXlsx, exportXlsx };
})();
