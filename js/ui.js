/* Интерфейс дашборда */
(function () {
  const NP = window.NP;
  const C = NP.calc;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const NB = ' ';
  const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
  const STATUSES = ['', 'В работе', 'Запросили список', 'Ждём сверку', 'Закрыто'];
  const MOTION = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DUR = MOTION ? 550 : 0;

  const fmt = {
    int: (n) => d3.format(',.0f')(n).replace(/,/g, NB),
    dec1: (n) => (n ? d3.format(',.1f')(n).replace(/,/g, NB).replace('.', ',') : ''),
    pct: (n) => String(n).replace('.', ',') + '%',
    short: (n) => {
      const a = Math.abs(n);
      if (a >= 1e6) return (n / 1e6).toFixed(1).replace('.', ',') + NB + 'млн';
      if (a >= 1e3) return Math.round(n / 1e3) + NB + 'тыс';
      return String(Math.round(n));
    },
    signed: (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmt.short(Math.abs(n)),
    date: (s) => (s ? s.slice(8, 10) + '.' + s.slice(5, 7) + '.' + s.slice(0, 4) : ''),
  };
  const emptyF = () => ({ branch: '', channel: '', year: '', q: '', org: '' });

  const S = {
    rows: [], prevRows: null, prevInfo: null, ctx: null, params: null, warnings: [], stats: null, demo: false,
    f: emptyF(),
    orgLimit: NP.config.pageOrgs, orgSort: 'amount', orgDir: -1,
    focusLimit: NP.config.pageFocus, focusPri: '', focusTag: '', focusSt: '',
    last: {}, kpiPrev: {},
  };

  /* ---------- Хранение на этом компьютере ---------- */
  const LS = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v === null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* хранилище недоступно */ } },
  };
  let marks = LS.get('np-marks', {});
  let goal = LS.get('np-goal', null);
  const idb = () => new Promise((res, rej) => {
    try {
      const r = indexedDB.open('np-files', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('f');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    } catch (e) { rej(e); }
  });
  const idbOp = (mode, fn) => idb().then((db) => new Promise((res) => {
    const t = db.transaction('f', mode); const q = fn(t.objectStore('f'));
    t.oncomplete = () => res(q && q.result); t.onerror = () => res(null); t.onabort = () => res(null);
  })).catch(() => null);
  const idbGet = (k) => idbOp('readonly', (s) => s.get(k));
  const idbSet = (k, v) => idbOp('readwrite', (s) => s.put(v, k));
  const idbDel = (k) => idbOp('readwrite', (s) => s.delete(k));

  /* ---------- Сообщения ---------- */
  const toastEl = $('#toast');
  function toast(text) {
    toastEl.textContent = text; toastEl.hidden = false;
    toastEl.classList.remove('show'); void toastEl.offsetWidth; toastEl.classList.add('show');
    clearTimeout(toast.t); toast.t = setTimeout(() => { toastEl.hidden = true; }, 2600);
  }
  async function copyText(text, okMsg) {
    try { await navigator.clipboard.writeText(text); toast(okMsg); }
    catch (e) { toast('Браузер не дал скопировать. Выделите текст и нажмите Ctrl+C.'); }
  }

  /* ---------- Загрузка файла ---------- */
  function showError(msg) { const e = $('#upload-error'); e.textContent = msg; e.hidden = !msg; }

  const readFile = (file) => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result); r.onerror = () => rej(new Error('Не удалось открыть файл.'));
    r.readAsArrayBuffer(file);
  });

  function parse(buf) {
    const res = NP.parseWorkbook(buf);
    if (!res.rows.length) throw new Error('В файле не найдено ни одного платежа.');
    return res;
  }

  async function openFile(file) {
    showError('');
    const title = $('.np-drop-title');
    title.textContent = 'Читаю файл «' + file.name + '»…';
    try {
      const buf = await readFile(file);
      const res = parse(buf);
      const old = await idbGet('cur');
      if (old && old.reportDate < res.reportDate) await idbSet('prev', old);
      await idbSet('cur', { name: file.name, buf, reportDate: res.reportDate, ts: Date.now() });
      await start(res, file.name, false);
    } catch (e) {
      console.error(e);
      showError('Не удалось прочитать файл: ' + e.message);
    } finally {
      title.textContent = 'Выберите файл или перетащите его сюда';
    }
  }

  async function loadPrev(reportDate) {
    const p = await idbGet('prev');
    if (!p || !(p.reportDate < reportDate)) return null;
    try { return { rows: NP.parseWorkbook(p.buf).rows, name: p.name, reportDate: p.reportDate }; } catch (e) { return null; }
  }

  async function start(res, name, demo) {
    S.rows = res.rows;
    S.demo = demo;
    S.ctx = C.context(res.rows, res.reportDate);
    S.params = C.fcParams(res.rows, S.ctx);
    S.warnings = res.warnings;
    S.stats = res.stats;
    S.fileName = name;
    const prev = demo ? demoPrev(res) : await loadPrev(res.reportDate);
    S.prevRows = prev ? prev.rows : null;
    S.prevInfo = prev;
    S.f = readHash() || emptyF();
    $('#f-q').value = S.f.q;
    S.kpiPrev = {};
    setupControls();
    $('#upload').hidden = true;
    $('#dash').hidden = false;
    $('#demo-banner').hidden = !demo;
    render();
    window.scrollTo(0, 0);
  }

  // Для примера: «прошлая выгрузка» — те же данные месяц назад плюс часть уже распознанных
  function demoPrev(res) {
    const d = new Date(res.reportDate); d.setMonth(d.getMonth() - 1);
    const pd = d.toISOString().slice(0, 10);
    const R = (i) => ((i * 2654435761) % 1000) / 1000;
    const rows = res.rows.filter((r) => r.date <= pd).concat(
      res.rows.filter((r, i) => r.date <= pd && R(i) < 0.12).map((r) => ({ ...r, id: r.id + 'x' })));
    return { rows, name: 'пример за прошлый месяц', reportDate: pd };
  }

  $('#file').addEventListener('change', (e) => { if (e.target.files[0]) openFile(e.target.files[0]); });
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => { if (e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]); });
  $('#demo').addEventListener('click', () => start(NP.demo(), 'Пример', true));
  $('#reload').addEventListener('click', () => {
    $('#dash').hidden = true; $('#upload').hidden = false; $('#file').value = ''; S.rows = [];
    history.replaceState(null, '', location.pathname + location.search);
    showSaved(); window.scrollTo(0, 0);
  });

  // Последняя выгрузка на этом компьютере
  async function showSaved() {
    const cur = await idbGet('cur');
    $('#saved').hidden = !cur;
    if (cur) $('#saved-name').textContent = cur.name + ' · отчёт на ' + fmt.date(cur.reportDate);
  }
  $('#saved-open').addEventListener('click', async () => {
    const cur = await idbGet('cur');
    if (!cur) return;
    try { await start(parse(cur.buf), cur.name, false); } catch (e) { showError('Не удалось открыть сохранённый файл: ' + e.message); }
  });
  $('#saved-forget').addEventListener('click', async () => {
    await idbDel('cur'); await idbDel('prev');
    $('#saved').hidden = true; toast('Сохранённые выгрузки удалены с этого компьютера');
  });
  showSaved();

  // Ручное сравнение с прошлой выгрузкой
  $('#cmp-file').addEventListener('change', async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try {
      const buf = await readFile(file);
      const res = parse(buf);
      if (res.reportDate >= S.ctx.reportDate) { toast('Этот файл не старше текущего (отчёт на ' + fmt.date(res.reportDate) + '). Выберите более раннюю выгрузку.'); return; }
      S.prevRows = res.rows; S.prevInfo = { name: file.name, reportDate: res.reportDate };
      if (!S.demo) await idbSet('prev', { name: file.name, buf, reportDate: res.reportDate, ts: Date.now() });
      render(); go('progress');
      toast('Сравнение с выгрузкой на ' + fmt.date(res.reportDate) + ' готово');
    } catch (err) { toast('Не удалось прочитать файл: ' + err.message); }
  });

  /* ---------- Ссылка на текущий вид ---------- */
  function writeHash() {
    const p = new URLSearchParams();
    ['branch', 'channel', 'year', 'q'].forEach((k) => { if (S.f[k]) p.set(k, S.f[k]); });
    const h = p.toString();
    history.replaceState(null, '', location.pathname + location.search + (h ? '#' + h : ''));
  }
  function readHash() {
    if (!location.hash || location.hash.length < 2) return null;
    const p = new URLSearchParams(location.hash.slice(1));
    const f = emptyF();
    const ok = (k, v) => S.rows.some((r) => r[k] === v);
    if (p.get('branch') && ok('branch', p.get('branch'))) f.branch = p.get('branch');
    if (p.get('channel') && ok('channel', p.get('channel'))) f.channel = p.get('channel');
    if (p.get('year') && ok('year', p.get('year'))) f.year = p.get('year');
    if (p.get('q')) f.q = p.get('q');
    return f;
  }
  $('#share').addEventListener('click', () => copyText(location.href, 'Ссылка скопирована. У коллеги откроются те же фильтры после загрузки выгрузки.'));
  $('#print').addEventListener('click', () => { try { window.print(); } catch (e) { toast('Печать недоступна в этом окне'); } });

  /* ---------- Фильтры ---------- */
  function fillSelect(sel, values, value) {
    sel.replaceChildren(new Option('Все', ''), ...values.map((v) => new Option(v, v)));
    sel.value = value || '';
  }

  function setupControls() {
    fillSelect($('#f-channel'), ['СТР', 'ТОО Аулетты', 'Не указан'], S.f.channel);
    fillSelect($('#f-year'), S.ctx.years, S.f.year);
    const st = $('#focus-st');
    st.replaceChildren(new Option('Все', ''), new Option('Без статуса', '-'), ...STATUSES.filter(Boolean).map((v) => new Option(v, v)));
    st.value = S.focusSt;
    $('#m-status').replaceChildren(...STATUSES.map((v) => new Option(v || 'Не выбран', v)));
    const w = $('#warnings');
    w.textContent = S.warnings.join(' ');
    w.hidden = !S.warnings.length;
    renderQuality();
  }

  function renderQuality() {
    const st = S.stats || {};
    const items = [
      ['ok', 'Прочитано платежей: ' + fmt.int(st.rows || S.rows.length) + (S.demo ? '' : ' с листов: ' + (S.fileName || ''))],
      [st.dup ? 'info' : 'ok', 'Повторы одного платежа на разных листах убраны: ' + fmt.int(st.dup || 0)],
      [st.noDate ? 'warn' : 'ok', 'Строк с суммой, но без даты выписки (пропущены): ' + fmt.int(st.noDate || 0)],
      [st.fixed ? 'info' : 'ok', 'Названий в сломанной кодировке восстановлено: ' + fmt.int(st.fixed || 0)],
      [st.unreadable ? 'warn' : 'ok', 'Названий не удалось прочитать (показаны по БИН): ' + fmt.int(st.unreadable || 0)],
      [st.noBin ? 'warn' : 'ok', 'Платежей без БИН: ' + fmt.int(st.noBin || 0)],
      [st.noChannel ? 'warn' : 'ok', 'Платежей без канала: ' + fmt.int(st.noChannel || 0)],
    ];
    if (st.unknownBranch && st.unknownBranch.length) items.push(['info', 'Регионы, которых нет в настройках (учтены): ' + st.unknownBranch.join(', ')]);
    const warn = items.filter((i) => i[0] === 'warn').length;
    $('#q-sum').textContent = warn ? 'есть ' + warn + ' замечания — раскройте' : 'всё в порядке';
    $('#quality').classList.toggle('has-warn', !!warn);
    $('#q-list').replaceChildren(...items.map(([k, t]) => { const li = document.createElement('li'); li.className = 'q-' + k; li.textContent = t; return li; }));
  }

  function setF(patch) {
    Object.assign(S.f, patch);
    if ('branch' in patch || 'channel' in patch || 'q' in patch) S.orgLimit = NP.config.pageOrgs;
    render();
  }
  const toggleF = (k, v) => setF({ [k]: S.f[k] === v ? '' : v });

  $('#f-branch').addEventListener('change', (e) => setF({ branch: e.target.value, org: '' }));
  $('#f-channel').addEventListener('change', (e) => setF({ channel: e.target.value }));
  $('#f-year').addEventListener('change', (e) => setF({ year: e.target.value }));
  let qt;
  $('#f-q').addEventListener('input', (e) => { clearTimeout(qt); qt = setTimeout(() => setF({ q: e.target.value.trim() }), 300); });
  $('#f-reset').addEventListener('click', () => { $('#f-q').value = ''; setF(emptyF()); });
  $('#f-toggle').addEventListener('click', (e) => {
    const open = $('#filters').classList.toggle('collapsed') === false;
    e.currentTarget.setAttribute('aria-expanded', String(open));
  });

  const CHIP = { branch: 'Регион', channel: 'Канал', year: 'Год', q: 'Поиск' };
  function renderChips() {
    const box = $('#chips'); box.replaceChildren();
    let n = 0;
    Object.keys(CHIP).forEach((k) => {
      if (!S.f[k]) return;
      n += 1;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'np-chip';
      b.setAttribute('aria-label', 'Убрать фильтр ' + CHIP[k] + ': ' + S.f[k]);
      b.textContent = CHIP[k] + ': ' + S.f[k];
      const x = document.createElement('i'); x.textContent = '×'; b.appendChild(x);
      b.addEventListener('click', () => { if (k === 'q') $('#f-q').value = ''; setF({ [k]: '' }); });
      box.appendChild(b);
    });
    $('#f-toggle').textContent = n ? 'Фильтры · выбрано ' + n : 'Фильтры';
  }

  /* ---------- Навигация по разделам ---------- */
  const go = (id) => { const t = document.getElementById(id); if (t) t.scrollIntoView({ behavior: MOTION ? 'smooth' : 'auto', block: 'start' }); };
  const navBtns = $$('#nav button');
  navBtns.forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));
  const spy = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (!en.isIntersecting) return;
      navBtns.forEach((b) => {
        const on = b.dataset.go === en.target.id;
        b.classList.toggle('on', on);
        if (on) { const nav = $('#nav'); const l = b.offsetLeft - nav.offsetLeft; if (l < nav.scrollLeft || l + b.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = l - 16; }
      });
    });
  }, { rootMargin: '-35% 0px -60% 0px' });
  navBtns.forEach((b) => { const t = document.getElementById(b.dataset.go); if (t) spy.observe(t); });
  const upBtn = $('#up');
  window.addEventListener('scroll', () => { upBtn.hidden = $('#dash').hidden || window.scrollY < 900; }, { passive: true });
  upBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: MOTION ? 'smooth' : 'auto' }));
  const barRO = new ResizeObserver(() => { document.documentElement.style.scrollPaddingTop = ($('#bar').offsetHeight + 12) + 'px'; });
  barRO.observe($('#bar'));

  // Появление разделов при прокрутке
  const reveal = new IntersectionObserver((entries) => entries.forEach((en) => {
    if (en.isIntersecting) { en.target.classList.add('in'); reveal.unobserve(en.target); }
  }), { rootMargin: '0px 0px -8% 0px' });
  $$('#dash .np-sec, #dash .np-kpis > .np-card').forEach((el) => { if (MOTION) { el.classList.add('rv'); reveal.observe(el); } });

  /* ---------- Подсказка ---------- */
  const tipEl = $('#tip');
  function tipShow(ev, head, lines) {
    tipEl.replaceChildren();
    const h = document.createElement('div'); h.className = 't-h'; h.textContent = head; tipEl.appendChild(h);
    lines.forEach((l) => { const d = document.createElement('div'); d.className = 't-m'; d.textContent = l; tipEl.appendChild(d); });
    tipEl.hidden = false;
    const w = tipEl.offsetWidth, h2 = tipEl.offsetHeight;
    tipEl.style.left = Math.max(4, Math.min(window.innerWidth - w - 4, ev.clientX + 12)) + 'px';
    tipEl.style.top = Math.max(4, ev.clientY - h2 - 10) + 'px';
  }
  const tipHide = () => { tipEl.hidden = true; };
  window.addEventListener('scroll', tipHide, { passive: true });
  document.addEventListener('click', () => setTimeout(tipHide, 0));

  function msg(el, text) {
    el.replaceChildren();
    const m = document.createElement('div'); m.className = 'np-msg'; m.textContent = text; el.appendChild(m);
  }

  /* ---------- Тексты и числа (с плавным счётчиком в карточках) ---------- */
  function countUp(el, to, f) {
    const from = S.kpiPrev[el.dataset.k + el.dataset.src] ?? 0;
    S.kpiPrev[el.dataset.k + el.dataset.src] = to;
    if (!MOTION || from === to) { el.textContent = f(to); return; }
    const t0 = performance.now();
    const step = (t) => {
      const p = Math.min(1, (t - t0) / DUR), e = 1 - Math.pow(1 - p, 3);
      el.textContent = f(from + (to - from) * e);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function fillTexts(src) {
    $$('[data-k]').forEach((el) => {
      const obj = src[el.dataset.src];
      if (!obj) return;
      const v = obj[el.dataset.k];
      if (v === undefined) return;
      const f = fmt[el.dataset.f];
      if (f && typeof v === 'number' && el.classList.contains('np-k-val')) countUp(el, v, f);
      else el.textContent = f ? f(v) : String(v);
    });
  }

  /* ---------- Горизонтальные столбцы ---------- */
  function hbar(el, rows, o) {
    if (!rows.length) { msg(el, 'Нет данных при выбранных фильтрах.'); return; }
    const W = Math.max(260, el.clientWidth), rowH = 40, padR = 150;
    const x = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.amount) || 1]).range([0, W - padR]);
    el.replaceChildren();
    const svg = d3.select(el).append('svg').attr('width', W).attr('height', rows.length * rowH).attr('role', 'img').attr('aria-label', o.aria);
    const g = svg.selectAll('g').data(rows).join('g').attr('class', o.onClick ? 'clickable' : '')
      .attr('transform', (d, i) => `translate(0,${i * rowH})`)
      .classed('dim', (d) => o.active && d[o.key] !== o.active)
      .on('mousemove', (e, d) => tipShow(e, o.label(d), o.tip(d))).on('mouseleave', tipHide);
    if (o.onClick) g.on('click', (e, d) => o.onClick(d));
    g.append('rect').attr('class', 'hit').attr('width', W).attr('height', rowH).attr('rx', 6).attr('fill', 'transparent');
    g.append('text').attr('class', 'lbl').attr('x', 4).attr('y', 14).text(o.label);
    g.append('rect').attr('x', 4).attr('y', 20).attr('height', 14).attr('rx', 3).attr('width', 0)
      .style('fill', (d) => (o.color ? o.color(d) : 'var(--c0)'))
      .transition().duration(DUR).delay((d, i) => (MOTION ? i * 25 : 0)).ease(d3.easeCubicOut)
      .attr('width', (d) => Math.max(2, x(d.amount)));
    g.append('text').attr('x', (d) => Math.max(2, x(d.amount)) + 10).attr('y', 31).style('opacity', MOTION ? 0 : 1).text(o.value)
      .transition().delay(MOTION ? DUR * 0.6 : 0).duration(MOTION ? 250 : 0).style('opacity', 1);
  }

  /* ---------- Остаток по годам ---------- */
  function yearChart(el, rows) {
    if (!rows.some((r) => r.amount)) { msg(el, 'Нет данных при выбранных фильтрах.'); return; }
    const W = Math.max(280, el.clientWidth), H = 300, m = { t: 28, r: 8, b: 44, l: 64 };
    const keys = ['ch_str', 'ch_aul', 'ch_na'], names = ['СТР', 'ТОО Аулетты', 'Не указан'], cols = ['var(--c0)', 'var(--c1)', 'var(--c2)'];
    const x = d3.scaleBand().domain(rows.map((r) => r.year)).range([m.l, W - m.r]).padding(0.28);
    const y = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.amount) || 1]).nice().range([H - m.b, m.t]);
    el.replaceChildren();
    const svg = d3.select(el).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Остаток по годам поступления с разбивкой по каналам');
    svg.append('g').attr('class', 'grid').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)).tickFormat('')).call((g) => g.select('.domain').remove());
    svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(fmt.short)).call((g) => g.select('.domain').remove());
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickSize(0)).call((g) => g.select('.domain').remove()).selectAll('text').attr('dy', '1.2em');
    d3.stack().keys(keys)(rows).forEach((layer, i) => {
      svg.append('g').selectAll('rect').data(layer).join('rect').attr('class', 'clickable')
        .attr('x', (d) => x(d.data.year)).attr('width', x.bandwidth()).attr('rx', 2)
        .attr('y', H - m.b).attr('height', 0).style('fill', cols[i])
        .classed('dim', (d) => S.f.year && d.data.year !== S.f.year)
        .on('click', (e, d) => toggleF('year', d.data.year))
        .on('mousemove', (e, d) => tipShow(e, d.data.year + ' · ' + names[i], [fmt.int(d.data[keys[i]]) + ' ₸ из ' + fmt.int(d.data.amount) + ' ₸', 'Платежей: ' + fmt.int(d.data.count) + ', организаций: ' + fmt.int(d.data.orgs)]))
        .on('mouseleave', tipHide)
        .transition().duration(DUR).delay((d, j) => (MOTION ? j * 40 : 0)).ease(d3.easeCubicOut)
        .attr('y', (d) => y(d[1])).attr('height', (d) => Math.max(0, y(d[0]) - y(d[1])));
    });
    const narrow = x.bandwidth() < 48;
    const lab = (n) => (narrow ? fmt.short(n).replace(/\s?(млн|тыс)/, (mm, u) => (u === 'млн' ? 'м' : 'т')) : fmt.short(n));
    svg.append('g').selectAll('text').data(rows).join('text').attr('class', 'lbl').attr('text-anchor', 'middle')
      .attr('x', (d) => x(d.year) + x.bandwidth() / 2).attr('y', (d) => y(d.amount) - 6)
      .style('font-size', narrow ? '10px' : null).text((d) => (d.amount ? lab(d.amount) : ''));
    svg.append('g').selectAll('text').data(rows).join('text').attr('text-anchor', 'middle')
      .attr('x', (d) => x(d.year) + x.bandwidth() / 2).attr('y', H - m.b + 34).text((d) => fmt.int(d.count) + ' пл.');
  }

  /* ---------- Топ-15 по прогнозу ---------- */
  function focusChart(el, focus) {
    const rows = focus.slice(0, 15);
    if (!rows.length) { msg(el, 'Нет данных при выбранных фильтрах.'); return; }
    const W = Math.max(280, el.clientWidth), rowH = 42, padR = 90;
    const x = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.end) || 1]).range([0, W - padR]);
    const cols = ['var(--bad)', 'var(--c0)', 'var(--muted-bar)'];
    el.replaceChildren();
    const svg = d3.select(el).append('svg').attr('width', W).attr('height', rows.length * rowH).attr('role', 'img').attr('aria-label', '15 компаний с наибольшим ожидаемым остатком');
    const g = svg.selectAll('g').data(rows).join('g').attr('class', 'clickable').attr('transform', (d, i) => `translate(0,${i * rowH})`)
      .on('click', (e, d) => openOrg(d.key))
      .on('mousemove', (e, d) => tipShow(e, d.org, [
        d.branch + ' · приоритет ' + d.priority,
        'Хвост прошлых лет: ' + fmt.int(d.old) + ' ₸',
        S.ctx.cur + ': ' + fmt.int(d.cur) + ' ₸',
        'Прогноз (остаток ' + S.ctx.cur + ' + ' + S.ctx.next + '): ' + fmt.int(d.end - d.old - d.cur) + ' ₸',
        'К концу ' + S.ctx.next + ' без расчистки: ' + fmt.int(d.end) + ' ₸',
      ])).on('mouseleave', tipHide);
    g.append('rect').attr('class', 'hit').attr('width', W).attr('height', rowH).attr('rx', 6).attr('fill', 'transparent');
    const maxCh = Math.max(20, Math.floor(W / 7.2));
    g.append('text').attr('class', 'lbl').attr('x', 4).attr('y', 14).text((d) => { const t = d.priority + ' · ' + d.org; return t.length > maxCh ? t.slice(0, maxCh - 1) + '…' : t; });
    const segs = (d) => [[0, d.old], [d.old, d.old + d.cur], [d.old + d.cur, d.end]];
    [0, 1, 2].forEach((i) => g.append('rect').attr('y', 20).attr('height', 14)
      .attr('x', (d) => 4 + x(segs(d)[i][0])).attr('width', 0).style('fill', cols[i])
      .transition().duration(DUR * 0.6).delay((d, j) => (MOTION ? j * 25 + i * DUR * 0.4 : 0))
      .attr('width', (d) => Math.max(0, x(segs(d)[i][1]) - x(segs(d)[i][0]))));
    g.append('text').attr('x', (d) => 4 + x(d.end) + 6).attr('y', 31).text((d) => fmt.short(d.end));
  }

  /* ---------- Таблицы ---------- */
  const td = (tr, text, cls) => { const c = document.createElement('td'); if (cls) c.className = cls; c.textContent = text; tr.appendChild(c); return c; };
  const th = (tr, text, cls, sortKey) => { const c = document.createElement('th'); if (cls) c.className = cls; c.textContent = text; if (sortKey) c.dataset.sort = sortKey; tr.appendChild(c); return c; };
  const emptyRow = (tb, cols, text) => { const tr = document.createElement('tr'); const c = td(tr, text, 'np-msg'); c.colSpan = cols; tb.appendChild(tr); };
  const linkCell = (tr, text, key) => {
    const c = document.createElement('td'); c.className = 'org';
    const b = document.createElement('button'); b.type = 'button'; b.className = 'np-link'; b.textContent = text;
    b.addEventListener('click', () => openOrg(key));
    c.appendChild(b); tr.appendChild(c);
  };
  const statusCell = (tr, key) => {
    const m = marks[key] || {};
    const c = td(tr, '', 'st');
    if (m.status) { const b = document.createElement('span'); b.className = 'np-st st-' + STATUSES.indexOf(m.status); b.textContent = m.status; c.appendChild(b); }
    if (m.owner) { const o = document.createElement('div'); o.className = 'np-owner'; o.textContent = m.owner; c.appendChild(o); }
    return c;
  };

  function matrixTable(rows) {
    const years = S.ctx.years;
    const hr = document.createElement('tr');
    th(hr, 'Регион'); years.forEach((y) => th(hr, y, 'num')); th(hr, 'Всего', 'num'); th(hr, 'Платежей', 'num');
    $('#matrix-head').replaceChildren(hr);
    const tb = $('#matrix-body'); tb.replaceChildren();
    if (!rows.length) { emptyRow(tb, years.length + 3, 'Нет данных при выбранных фильтрах.'); return; }
    const max = d3.max(rows.filter((r) => r.kind === 'branch'), (r) => d3.max(years, (y) => r[y])) || 1;
    rows.forEach((r) => {
      const tr = document.createElement('tr'); if (r.kind === 'sub') tr.className = 'sub';
      if (r.kind === 'branch') { tr.classList.add('clickable'); tr.addEventListener('click', () => toggleF('branch', r.label)); }
      td(tr, r.kind === 'sub' ? 'Итого по всем регионам' : r.label);
      years.forEach((y) => {
        const c = td(tr, r[y] ? fmt.int(r[y]) : '', 'num');
        if (r.kind === 'branch' && r[y]) c.style.background = `color-mix(in srgb, var(--c0) ${Math.round(6 + 64 * Math.sqrt(r[y] / max))}%, transparent)`;
      });
      td(tr, fmt.int(r.total), 'num'); td(tr, fmt.int(r.count), 'num');
      tb.appendChild(tr);
    });
  }

  function regDynTable(rows) {
    const hasPrev = !!S.prevRows;
    const hr = document.createElement('tr');
    th(hr, '№', 'num'); th(hr, 'Регион'); th(hr, 'Остаток, ₸', 'num');
    th(hr, 'С начала ' + S.ctx.cur + ', ₸', 'num'); th(hr, 'То же время ' + (Number(S.ctx.cur) - 1) + ', ₸', 'num'); th(hr, 'Рост год к году', 'num');
    if (hasPrev) th(hr, 'К прошлой выгрузке', 'num');
    $('#regdyn-head').replaceChildren(hr);
    $('#regdyn-note').textContent = hasPrev ? ' Последняя колонка — как изменился остаток с выгрузки на ' + fmt.date(S.prevInfo.reportDate) + '.' : '';
    const tb = $('#regdyn-body'); tb.replaceChildren();
    if (!rows.length) { emptyRow(tb, hasPrev ? 7 : 6, 'Нет данных при выбранных фильтрах.'); return; }
    rows.forEach((r, i) => {
      const tr = document.createElement('tr'); tr.className = 'clickable';
      if (S.f.branch === r.branch) tr.classList.add('picked');
      tr.addEventListener('click', () => toggleF('branch', r.branch));
      td(tr, String(i + 1), 'num muted'); td(tr, r.branch, 'strong'); td(tr, fmt.int(r.amount), 'num');
      td(tr, fmt.int(r.ytd), 'num'); td(tr, fmt.int(r.prevYtd), 'num');
      const y = td(tr, r.yoy === null ? (r.ytd ? 'новое' : '—') : (r.yoy > 0 ? '▲ +' : r.yoy < 0 ? '▼ ' : '') + fmt.pct(r.yoy), 'num trend');
      const yc = r.yoy === null ? (r.ytd ? 'up' : '') : r.yoy > 10 ? 'up' : r.yoy < -10 ? 'down' : '';
      if (yc) y.classList.add(yc);
      if (hasPrev) { const d = td(tr, r.delta === null ? '—' : fmt.signed(r.delta), 'num trend'); if (r.delta) d.classList.add(r.delta > 0 ? 'up' : 'down'); }
      tb.appendChild(tr);
    });
  }

  function orgsTable(focus) {
    const years = S.ctx.years;
    const hr = document.createElement('tr');
    th(hr, 'Организация', '', 'org'); th(hr, 'БИН'); th(hr, 'Регион', '', 'branch'); th(hr, 'Канал');
    years.forEach((y) => th(hr, y, 'num', 'y:' + y));
    th(hr, 'Платежей', 'num', 'count'); th(hr, 'Остаток, ₸', 'num', 'amount'); th(hr, 'Последний', '', 'last'); th(hr, 'Статус');
    hr.querySelectorAll('th[data-sort]').forEach((h) => {
      h.classList.toggle('sorted', h.dataset.sort === S.orgSort);
      h.classList.toggle('asc', h.dataset.sort === S.orgSort && S.orgDir === 1);
      h.addEventListener('click', () => {
        const k = h.dataset.sort;
        if (S.orgSort === k) S.orgDir *= -1; else { S.orgSort = k; S.orgDir = (k === 'org' || k === 'branch') ? 1 : -1; }
        orgsTable(S.last.focus);
      });
    });
    $('#orgs-head').replaceChildren(hr);
    const tb = $('#orgs-body'); tb.replaceChildren();
    if (!focus.length) { emptyRow(tb, years.length + 8, 'Нет организаций при выбранных фильтрах.'); $('#orgs-shown').textContent = ''; $('#orgs-more').hidden = true; $('#orgs-all').hidden = true; return; }
    const val = (r) => (S.orgSort.startsWith('y:') ? r.byYear[S.orgSort.slice(2)] : r[S.orgSort]);
    const rows = focus.slice().sort((a, b) => {
      const va = val(a), vb = val(b);
      return (typeof va === 'number' ? va - vb : String(va).localeCompare(String(vb), 'ru')) * S.orgDir;
    });
    rows.slice(0, S.orgLimit).forEach((r) => {
      const tr = document.createElement('tr'); if (S.f.org === r.key) tr.className = 'picked';
      linkCell(tr, r.org, r.key);
      td(tr, r.bin); td(tr, r.branch); td(tr, r.channel);
      years.forEach((y) => td(tr, fmt.dec1(r.byYear[y]), 'num'));
      td(tr, fmt.int(r.count), 'num'); td(tr, fmt.int(r.amount), 'num'); td(tr, fmt.date(r.last));
      statusCell(tr, r.key);
      tb.appendChild(tr);
    });
    $('#orgs-shown').textContent = 'Показано ' + Math.min(rows.length, S.orgLimit) + ' из ' + rows.length;
    $('#orgs-more').hidden = $('#orgs-all').hidden = rows.length <= S.orgLimit;
  }
  $('#orgs-more').addEventListener('click', () => { S.orgLimit += NP.config.pageOrgs; orgsTable(S.last.focus); });
  $('#orgs-all').addEventListener('click', () => { S.orgLimit = 1e9; orgsTable(S.last.focus); });

  const focusRows = () => S.last.focus.filter((r) => (!S.focusPri || r.priority === S.focusPri) && (!S.focusTag || r.tags.includes(S.focusTag)) &&
    (!S.focusSt || (S.focusSt === '-' ? !(marks[r.key] && marks[r.key].status) : (marks[r.key] && marks[r.key].status) === S.focusSt)));
  function focusTable() {
    const tb = $('#focus-body'); tb.replaceChildren();
    const rows = focusRows();
    if (!rows.length) { emptyRow(tb, 11, 'Нет компаний при выбранных фильтрах.'); $('#focus-shown').textContent = ''; $('#focus-more').hidden = true; return; }
    rows.slice(0, S.focusLimit).forEach((r) => {
      const tr = document.createElement('tr'); if (S.f.org === r.key) tr.className = 'picked';
      const p = td(tr, '', 'pri pri-' + r.priority);
      p.title = r.priority === 'A' ? 'Ожидаемый остаток ≥ 1 млн ₸' : (r.priority === 'B' ? '300 тыс – 1 млн ₸' : 'до 300 тыс ₸');
      const pb = document.createElement('span'); pb.textContent = r.priority; p.appendChild(pb);
      linkCell(tr, r.org, r.key);
      td(tr, r.branch);
      td(tr, r.old ? fmt.int(r.old) : '', 'num'); td(tr, r.cur ? fmt.int(r.cur) : '', 'num');
      td(tr, r.fc ? fmt.int(r.fc) + (r.rough ? ' *' : '') : '', 'num'); td(tr, fmt.int(r.end), 'num strong');
      td(tr, String(r.years), 'num'); td(tr, r.tags, 'tags'); statusCell(tr, r.key); td(tr, r.action, 'action');
      tb.appendChild(tr);
    });
    $('#focus-shown').textContent = 'Показано ' + Math.min(rows.length, S.focusLimit) + ' из ' + rows.length + ' · * — грубый прогноз (1–2 платежа в текущем году)';
    $('#focus-more').hidden = rows.length <= S.focusLimit;
  }
  $('#focus-pri').addEventListener('change', (e) => { S.focusPri = e.target.value; S.focusLimit = NP.config.pageFocus; focusTable(); });
  $('#focus-tag').addEventListener('change', (e) => { S.focusTag = e.target.value; S.focusLimit = NP.config.pageFocus; focusTable(); });
  $('#focus-st').addEventListener('change', (e) => { S.focusSt = e.target.value; S.focusLimit = NP.config.pageFocus; focusTable(); });
  $('#focus-more').addEventListener('click', () => { S.focusLimit += NP.config.pageFocus; focusTable(); });
  const exportRows = () => {
    const head = ['Приоритет', 'Организация', 'БИН', 'Регион', 'Хвост прошлых лет', S.ctx.cur, 'Прогноз ' + S.ctx.next, 'К концу ' + S.ctx.next, 'Лет с долгом', 'Признаки', 'Статус', 'Ответственный', 'Комментарий', 'Что сделать'];
    return [head].concat(focusRows().map((r) => { const m = marks[r.key] || {}; return [r.priority, r.org, r.bin, r.branch, r.old, r.cur, r.fc, r.end, r.years, r.tags, m.status || '', m.owner || '', m.note || '', r.action]; }));
  };
  $('#focus-copy').addEventListener('click', () => {
    const text = exportRows().map((row) => row.map((v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');
    copyText(text, 'Скопировано ' + (exportRows().length - 1) + ' строк — вставьте в Excel');
  });
  $('#focus-csv').addEventListener('click', () => {
    const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const blob = new Blob(['﻿' + exportRows().map((r) => r.map(q).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'фокус-компании.csv'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  /* ---------- Изменения с прошлой выгрузки ---------- */
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function stat(label, value, sub, cls) {
    const d = el('div', 'np-stat ' + (cls || ''));
    d.append(el('div', 'np-k-label', label), el('div', 'np-stat-val', value), el('div', 'np-k-sub', sub));
    return d;
  }
  function renderCompare() {
    const box = $('#cmp-body'); box.replaceChildren();
    if (!S.prevRows) {
      box.append(el('p', 'np-note', 'Загрузите выгрузку за прошлый месяц — дашборд покажет, сколько распознано, сколько добавилось и какие компании закрыли долг. В следующий раз сравнение произойдёт само: на этом компьютере запоминаются две последние выгрузки.'));
      const b = el('button', 'np-btn np-primary', 'Выбрать прошлую выгрузку');
      b.type = 'button'; b.addEventListener('click', () => $('#cmp-file').click());
      box.append(b);
      return;
    }
    const cmp = C.compare(C.filter(S.prevRows, S.f, true), C.filter(S.rows, S.f, true));
    const delta = cmp.curTotal - cmp.prevTotal;
    box.append(el('p', 'np-note', 'Отчёт на ' + fmt.date(S.ctx.reportDate) + ' против ' + fmt.date(S.prevInfo.reportDate) + ' (' + S.prevInfo.name + '). Учитываются выбранные фильтры.'));
    const grid = el('div', 'np-stats');
    grid.append(
      stat('Распознано', fmt.short(cmp.closedAmount) + ' ₸', fmt.int(cmp.closedCount) + ' платежей ушли из остатка', 'good'),
      stat('Добавилось', fmt.short(cmp.addedAmount) + ' ₸', fmt.int(cmp.addedCount) + ' новых нераспознанных', 'bad'),
      stat('Остаток', fmt.signed(delta) + ' ₸', 'было ' + fmt.short(cmp.prevTotal) + ', стало ' + fmt.short(cmp.curTotal), delta > 0 ? 'bad' : 'good'),
      stat('Закрыли долг', fmt.int(cmp.orgsClosed), 'компаний без остатка', 'good'));
    box.append(grid);
    if (cmp.topClosed.length) {
      box.append(el('h3', 'np-h3', 'Больше всего распознано'));
      const ul = el('ul', 'np-top-list');
      cmp.topClosed.forEach((o) => {
        const li = el('li');
        li.append(el('span', '', o.org + (o.full ? ' — долг закрыт' : '')), el('b', '', fmt.int(o.amount) + ' ₸'));
        ul.append(li);
      });
      box.append(ul);
    }
  }

  /* ---------- Цель ---------- */
  const oldSum = (yr) => Math.round(S.rows.filter((r) => r.year < yr).reduce((t, r) => t + r.amount, 0));
  function renderGoal() {
    const box = $('#goal-body'); box.replaceChildren();
    if (!goal) {
      box.append(el('p', 'np-note', 'Поставьте цель — например, сократить остаток платежей прошлых лет вдвое к середине года. При каждой новой выгрузке здесь будет видно, идёте ли вы по плану.'));
      const form = el('form', 'np-goal-form');
      const nextJul = (Number(S.ctx.cur) + (Number(S.ctx.reportDate.slice(5, 7)) >= 6 ? 1 : 0)) + '-06-30';
      form.innerHTML = '<label class="np-f"><span>Сократить на, %</span><input class="np-input" id="g-pct" type="number" min="5" max="100" step="5" value="50"></label>'
        + '<label class="np-f"><span>К дате</span><input class="np-input" id="g-by" type="date"></label>'
        + '<button class="np-btn np-primary" type="submit">Поставить цель</button>';
      form.querySelector('#g-by').value = nextJul;
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const pct = Math.max(1, Math.min(100, Number(form.querySelector('#g-pct').value) || 50));
        const by = form.querySelector('#g-by').value || nextJul;
        goal = { pct, by, year: S.ctx.cur, base: oldSum(S.ctx.cur), from: S.ctx.reportDate };
        LS.set('np-goal', goal); renderGoal(); toast('Цель сохранена на этом компьютере');
      });
      box.append(form);
      return;
    }
    const now = oldSum(goal.year);
    const target = goal.base * goal.pct / 100;
    const done = goal.base - now;
    const prog = target ? Math.max(0, Math.min(1, done / target)) : 0;
    const d0 = Date.parse(goal.from), d1 = Date.parse(goal.by), dn = Date.parse(S.ctx.reportDate);
    const plan = d1 > d0 ? Math.max(0, Math.min(1, (dn - d0) / (d1 - d0))) : 1;
    const onTrack = prog >= plan - 0.02;
    box.append(el('p', 'np-goal-title', 'Сократить остаток платежей до ' + goal.year + ' г. на ' + goal.pct + '% к ' + fmt.date(goal.by)));
    const bar = el('div', 'np-goal-bar');
    const fill = el('div', 'np-goal-fill ' + (onTrack ? 'good' : 'bad')); fill.style.width = '0%';
    const mark = el('div', 'np-goal-plan'); mark.style.left = (plan * 100) + '%'; mark.title = 'По плану на дату отчёта';
    bar.append(fill, mark); box.append(bar);
    requestAnimationFrame(() => { fill.style.width = (prog * 100) + '%'; });
    const grid = el('div', 'np-stats');
    grid.append(
      stat('Выполнено', Math.round(prog * 100) + '%', 'по плану на сегодня — ' + Math.round(plan * 100) + '%', onTrack ? 'good' : 'bad'),
      stat('Было', fmt.short(goal.base) + ' ₸', 'на ' + fmt.date(goal.from)),
      stat('Сейчас', fmt.short(now) + ' ₸', 'цель — ' + fmt.short(goal.base - target) + ' ₸'));
    box.append(grid);
    box.append(el('p', 'np-note', onTrack ? 'Идёте по плану.' : 'Отстаёте от плана: чтобы успеть, нужно распознавать быстрее. Начните с компаний приоритета A и быстрых побед.'));
    const reset = el('button', 'np-btn', 'Изменить цель'); reset.type = 'button';
    reset.addEventListener('click', () => { goal = null; LS.set('np-goal', null); renderGoal(); });
    box.append(reset);
  }

  /* ---------- Карточка компании ---------- */
  function openOrg(key) {
    S.opener = document.activeElement;
    setF({ org: S.f.org === key ? '' : key });
    if (S.f.org) setTimeout(() => $('#org-close').focus(), 30);
  }
  const closeOrg = () => { if (!S.f.org) return; setF({ org: '' }); if (S.opener && document.contains(S.opener)) S.opener.focus(); };
  $('#org-close').addEventListener('click', closeOrg);
  $('#shade').addEventListener('click', closeOrg);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeOrg(); });

  function saveMark() {
    const k = S.f.org; if (!k) return;
    const m = { owner: $('#m-owner').value.trim(), status: $('#m-status').value, note: $('#m-note').value.trim(), ts: Date.now() };
    if (!m.owner && !m.status && !m.note) delete marks[k]; else marks[k] = m;
    LS.set('np-marks', marks);
    $('#m-saved').textContent = 'Сохранено на этом компьютере · ' + new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    focusTable(); orgsTable(S.last.focus);
  }
  let mt;
  ['#m-owner', '#m-note'].forEach((s) => $(s).addEventListener('input', () => { clearTimeout(mt); mt = setTimeout(saveMark, 400); }));
  $('#m-status').addEventListener('change', saveMark);
  $('#letter-copy').addEventListener('click', () => copyText($('#letter-text').value, 'Письмо скопировано'));

  function letterText(rows, f) {
    const tot = rows.reduce((t, r) => t + r.amount, 0);
    const list = rows.slice(0, 15).map((r) => '— ' + fmt.date(r.date) + ', ' + fmt.int(r.amount) + ' ₸' + (r.ref ? ', референс ' + r.ref : ''));
    const more = rows.length > 15 ? '\n— и ещё ' + (rows.length - 15) + ' платежей' : '';
    const first = rows[rows.length - 1], last = rows[0];
    return 'Уважаемые коллеги!\n\n'
      + 'От вашей организации (' + (f ? f.org : rows[0].org) + (rows[0].bin ? ', БИН ' + rows[0].bin : '') + ') поступили страховые взносы, которые мы не можем разнести по застрахованным работникам: '
      + rows.length + ' платежей на сумму ' + fmt.int(tot) + ' ₸ за период с ' + fmt.date(first.date) + ' по ' + fmt.date(last.date) + '.\n\n'
      + 'Просим направить списки застрахованных (реестр MT102 или файл Excel) по каждому платежу: ФИО, ИИН, сумма взноса, период.\n\n'
      + 'Платежи:\n' + list.join('\n') + more + '\n\n'
      + 'Чтобы в дальнейшем взносы распознавались сразу, просим отправлять список вместе с платежом и указывать в назначении платежа БИН, период и вид страхования.\n\n'
      + 'С уважением,\n';
  }

  function orgPayments() {
    const sec = $('#org-payments');
    const open = !!S.f.org;
    sec.hidden = !open; $('#shade').hidden = !open;
    document.body.classList.toggle('lock', open);
    if (!open) return;
    const rows = S.rows.filter((r) => r.key === S.f.org).sort((a, b) => (a.date < b.date ? 1 : -1));
    if (!rows.length) return;
    const f = C.focus(rows, S.ctx, S.params)[0];
    const tot = rows.reduce((t, r) => t + r.amount, 0);
    const brs = Array.from(new Set(rows.map((r) => r.branch))).join(', ');
    $('#org-name').textContent = rows[0].org;
    $('#org-meta').textContent = (rows[0].bin ? 'БИН ' + rows[0].bin + ' · ' : '') + brs + ' · ' + fmt.int(rows.length) + ' платежей на ' + fmt.int(tot) + ' ₸';

    // Сводка: приоритет, признаки, действие, мини-график по годам
    const sum = $('#org-sum'); sum.replaceChildren();
    const head = el('div', 'np-org-head');
    const pb = el('span', 'np-pri pri-' + f.priority, f.priority); pb.title = 'Приоритет';
    head.append(pb, el('div', '', 'К концу ' + S.ctx.next + ' без расчистки: '), el('b', '', fmt.int(f.end) + ' ₸'));
    sum.append(head);
    if (f.tags) sum.append(el('div', 'np-tags', f.tags));
    sum.append(el('p', 'np-org-act', f.action));
    const mx = Math.max(...S.ctx.years.map((y) => f.byYear[y] || 0), 0.001);
    const yb = el('div', 'np-mini');
    S.ctx.years.forEach((y) => {
      const v = f.byYear[y] || 0;
      const col = el('div', 'np-mini-col');
      const bar = el('div', 'np-mini-bar' + (y < S.ctx.cur ? ' old' : ''));
      bar.style.height = '0%'; col.title = y + ': ' + fmt.dec1(v) + ' тыс ₸';
      col.append(el('span', 'np-mini-v', v ? fmt.short(v * 1000) : ''), bar, el('span', 'np-mini-y', y));
      yb.append(col);
      requestAnimationFrame(() => { bar.style.height = Math.max(v ? 3 : 0, v / mx * 100) + '%'; });
    });
    sum.append(el('div', 'np-k-label', 'Остаток по годам поступления'), yb);

    const m = marks[S.f.org] || {};
    $('#m-owner').value = m.owner || ''; $('#m-status').value = m.status || ''; $('#m-note').value = m.note || '';
    $('#m-saved').textContent = m.ts ? 'Последнее изменение: ' + new Date(m.ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'Сохраняется автоматически на этом компьютере.';
    $('#letter-text').value = letterText(rows, f);

    const tb = $('#pay-body'); tb.replaceChildren();
    rows.forEach((r) => {
      const tr = document.createElement('tr');
      td(tr, fmt.date(r.date)); td(tr, r.id); td(tr, fmt.int(r.amount), 'num'); td(tr, fmt.int(r.payment), 'num');
      td(tr, r.list_type); td(tr, r.posting); td(tr, r.channel); td(tr, r.ref); td(tr, r.purpose, 'purpose');
      tb.appendChild(tr);
    });
  }

  /* ---------- Отрисовка ---------- */
  function render() {
    if (!S.rows.length) return;
    const ctx = S.ctx;
    const sel = C.filter(S.rows, S.f, true);
    const selAll = C.filter(S.rows, S.f, false);
    const prevSel = S.prevRows ? C.filter(S.prevRows, S.f, true) : null;
    const kpi = C.kpi(sel, ctx);
    const focus = C.focus(sel, ctx, S.params);
    const ins = C.insights(sel, focus, ctx, S.params);
    S.last = { focus };
    writeHash();

    const rm = ins.recent_months.map((m) => MONTHS[m - 1]);
    const ctxText = {
      ...ctx,
      prevYear: String(Number(ctx.cur) - 1),
      reportDateRu: fmt.date(ctx.reportDate),
      veryOldTo: String(Number(ctx.cur) - 4),
      chronicYears: String(NP.config.chronicYears),
      nYears: String(ctx.years.length),
      recentLabel: rm.length > 1 ? rm[0] + '–' + rm[rm.length - 1] + ' ' + ctx.cur + ' г.' : (rm[0] || '') + ' ' + ctx.cur + ' г.',
    };
    fillTexts({ kpi, ins, par: S.params, ctx: ctxText });
    renderChips();
    const kd = $('#kpi-delta');
    if (prevSel) {
      const d = kpi.amount - Math.round(prevSel.reduce((t, r) => t + r.amount, 0));
      kd.textContent = fmt.signed(d) + ' ₸ к выгрузке на ' + fmt.date(S.prevInfo.reportDate);
      kd.className = 'np-k-sub np-delta ' + (d > 0 ? 'up' : 'down');
    } else { kd.textContent = 'плановая сумма к распознанию'; kd.className = 'np-k-sub'; }

    const branches = Array.from(new Set(S.rows.map((r) => r.branch))).sort((a, b) => a.localeCompare(b, 'ru'));
    fillSelect($('#f-branch'), branches, S.f.branch);
    ['channel', 'year'].forEach((k) => { $('#f-' + k).value = S.f[k]; });

    renderCompare();
    renderGoal();
    yearChart($('#year-chart'), C.byYear(selAll, ctx));
    const ageCols = ['var(--c0)', 'var(--c0)', 'var(--warn)', 'var(--warn)', 'var(--bad)', 'var(--bad)'];
    const age = C.aging(sel, ctx).map((d, i) => ({ ...d, i }));
    hbar($('#age-chart'), age.some((d) => d.amount) ? age : [], {
      key: 'label', aria: 'Остаток по возрасту долга', label: (d) => d.label,
      value: (d) => fmt.short(d.amount) + ' · ' + fmt.pct(d.share), color: (d) => ageCols[d.i],
      tip: (d) => [fmt.int(d.amount) + ' ₸ · ' + fmt.pct(d.share), 'Платежей: ' + fmt.int(d.count)],
    });
    const chCol = { 'СТР': 'var(--c0)', 'ТОО Аулетты': 'var(--c1)', 'Не указан': 'var(--c2)' };
    hbar($('#ch-chart'), C.byChannel(sel), {
      key: 'channel', active: S.f.channel, aria: 'Остаток по каналам', label: (d) => d.channel,
      value: (d) => fmt.short(d.amount) + ' · ' + fmt.pct(d.share), color: (d) => chCol[d.channel],
      tip: (d) => [fmt.int(d.amount) + ' ₸ · ' + fmt.pct(d.share), 'Платежей: ' + fmt.int(d.count)],
      onClick: (d) => toggleF('channel', d.channel),
    });
    hbar($('#branch-chart'), C.byBranch(sel), {
      key: 'branch', active: S.f.branch, aria: 'Остаток по регионам', label: (d) => d.branch,
      value: (d) => fmt.short(d.amount) + ' (' + fmt.int(d.count) + ')',
      tip: (d) => [fmt.int(d.amount) + ' ₸ · ' + fmt.pct(d.share), 'Платежей: ' + fmt.int(d.count) + ', организаций: ' + fmt.int(d.orgs)],
      onClick: (d) => setF({ branch: S.f.branch === d.branch ? '' : d.branch, org: '' }),
    });
    regDynTable(C.regionDyn(sel, ctx, prevSel));
    focusChart($('#focus-chart'), focus);
    matrixTable(C.matrix(selAll, ctx));
    focusTable();
    orgsTable(focus);
    orgPayments();
  }

  let rt, lastW = window.innerWidth;
  window.addEventListener('resize', () => {
    if (window.innerWidth === lastW) return;
    lastW = window.innerWidth; clearTimeout(rt); rt = setTimeout(render, 200);
  });
})();
