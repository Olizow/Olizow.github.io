/* Пример на придуманных данных — чтобы посмотреть дашборд без своей выгрузки. */
(function () {
  const NP = window.NP;
  const rnd = (seed) => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const pad = (n) => String(n).padStart(2, '0');

  NP.demo = function () {
    const R = rnd(42);
    const pick = (a) => a[Math.floor(R() * a.length)];
    const now = new Date();
    const cur = now.getFullYear();
    const reportDate = `${cur}-${pad(now.getMonth() + 1)}-${pad(Math.min(now.getDate(), 28))}`;
    const branches = Object.values(NP.config.directors).flat();
    const a = ['Степной', 'Каспийский', 'Алтын', 'Северный', 'Жаик', 'Сары', 'Восточный', 'Нур', 'Береке', 'Арна', 'Достык', 'Тениз'];
    const b = ['Строй', 'Агро', 'Транс', 'Сервис', 'Энерго', 'Логистик', 'Медиа', 'Пром', 'Трейд', 'Инвест'];
    const orgs = [];
    for (let i = 0; i < 70; i++) {
      orgs.push({
        org: `ТОО «${pick(a)} ${pick(b)}»`, bin: String(100000000000 + Math.floor(R() * 899999999999)).slice(0, 12),
        branch: pick(branches), channel: pick(['СТР', 'СТР', 'ТОО Аулетты', 'Не указан']),
        weight: Math.pow(R(), 2.2) * 6 + 0.2, since: cur - Math.floor(R() * 6),
      });
    }
    const rows = [];
    let id = 50000;
    const maxMonth = Number(reportDate.slice(5, 7));
    orgs.forEach((o) => {
      for (let y = o.since; y <= cur; y++) {
        const n = Math.round(o.weight * (1 + R() * 3) * (y === cur ? 0.9 : 0.6));
        for (let k = 0; k < n; k++) {
          const m = 1 + Math.floor(R() * (y === cur ? maxMonth : 12));
          const d = 1 + Math.floor(R() * (y === cur && m === maxMonth ? Number(reportDate.slice(8)) : 28));
          const date = `${y}-${pad(m)}-${pad(d)}`;
          const amount = Math.round((20000 + R() * 260000 * o.weight) * 100) / 100;
          const mt = R() < 0.3;
          id += 1;
          rows.push({
            id: String(id), date, year: String(y), month: date.slice(0, 7),
            amount, payment: mt ? Math.round(amount * (1.5 + R() * 3)) : amount,
            bin: o.bin, key: o.bin, org: o.org, branch: o.branch, director: NP.config.defaultDirector,
            channel: R() < 0.85 ? o.channel : 'Не указан', list_type: mt ? 'MT102' : 'Без списка',
            posting: R() < 0.12 ? 'Проведен' : '', insis: R() < 0.08 ? 'ИНСИС' : '',
            ref: 'R' + id, purpose: 'Страховые взносы за ' + pad(m) + '.' + y + ', БИН ' + o.bin,
          });
        }
      }
    });
    return {
      rows, reportDate, sheets: ['Пример'], warnings: [],
      stats: { rows: rows.length, noDate: 0, dup: 0, fixed: 0, unreadable: 0, noBin: 0, noChannel: rows.filter((r) => r.channel === 'Не указан').length, unknownBranch: [] },
    };
  };
})();
