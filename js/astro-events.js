/**
 * AstroEvents - calendário de eventos astronômicos relevantes pra astrofotografia.
 *
 * Duas fontes:
 * - RECURRING: chuvas de meteoros, solstícios e equinócios. Datas de pico aproximadas
 *   (±1 dia), geradas pra QUALQUER ano. A iluminação da Lua na noite do pico é calculada
 *   (Moon.phaseForDate) — por isso não precisa mais reescrever isso todo ano.
 * - ONE_OFF: eventos únicos (eclipses, oposições, conjunções, cometas), curados por ano.
 *   Fontes: NASA, NAO Japão, ALPO, Planetary Society. Atualizar quando virar o ano.
 */
window.AstroEvents = (function () {
  // tipo: 'meteor' | 'conjunction' | 'eclipse' | 'comet' | 'planet' | 'special'

  // md = 'MM-DD' do pico. dark=true → "fotogênico" só se a Lua estiver fraca.
  const RECURRING = [
    { md: '01-03', type: 'meteor', name: 'Quadrantídeos', detail: 'Até ~40 meteoros/h no pico (curto). Radiante muito ao norte: fraco no hemisfério sul.', dark: true },
    { md: '04-22', type: 'meteor', name: 'Líridas', detail: 'Pico: ~20 meteoros/h.', dark: true },
    { md: '05-06', type: 'meteor', name: 'Eta Aquarídeos', detail: 'Até ~50 meteoros/h antes do amanhecer. Detritos do Halley. Melhor no hemisfério sul.', dark: true },
    { md: '07-30', type: 'meteor', name: 'Delta Aquarídeos Sul', detail: 'Pico: ~25 meteoros/h. Favorece o hemisfério sul.', dark: true },
    { md: '08-12', type: 'meteor', name: 'Perseidas', detail: '60–100 meteoros/h no hemisfério norte; bem menos no sul (radiante baixo).', dark: true },
    { md: '10-08', type: 'meteor', name: 'Dracônidas', detail: 'Pico curto, geralmente fraco. Melhor no hemisfério norte.', dark: true },
    { md: '10-21', type: 'meteor', name: 'Oriônidas', detail: 'Pico: ~20 meteoros/h. Detritos do Halley. Boas nos dois hemisférios.', dark: true },
    { md: '11-17', type: 'meteor', name: 'Leônidas', detail: 'Pico: ~15 meteoros/h, depois da meia-noite.', dark: true },
    { md: '12-14', type: 'meteor', name: 'Gemínidas', detail: 'A chuva mais forte do ano: até ~120 meteoros/h, brilhantes. Boa nos dois hemisférios.', dark: true },
    { md: '12-22', type: 'meteor', name: 'Ursídeos', detail: 'Pico: ~10 meteoros/h. Só hemisfério norte.', dark: true },
    { md: '03-20', type: 'special', name: 'Equinócio de março', detail: 'Início do outono no hemisfério sul — noites ficando mais longas.' },
    { md: '06-21', type: 'special', name: 'Solstício de junho', detail: 'Noite mais longa do ano no hemisfério sul. Centro da Via Láctea (Sagitário) alto a noite toda.' },
    { md: '09-22', type: 'special', name: 'Equinócio de setembro', detail: 'Início da primavera no hemisfério sul.' },
    { md: '12-21', type: 'special', name: 'Solstício de dezembro', detail: 'Noite mais curta do ano no hemisfério sul. Órion e Carina subindo à noite.' },
  ];

  const ONE_OFF = {
    2026: [
      { date: '2026-01-07', type: 'comet', name: 'Cometa 24P/Schaumasse', detail: 'Periélio. Visível no céu do amanhecer com binóculo.', photogenic: true },
      { date: '2026-01-10', type: 'planet', name: 'Júpiter em oposição', detail: 'Melhor noite do ano para fotografar Júpiter. Brilho máximo.', photogenic: true },
      { date: '2026-02-28', type: 'conjunction', name: 'Parada planetária', detail: 'Mercúrio, Vênus, Netuno, Saturno, Urano e Júpiter visíveis juntos após o pôr do sol.', photogenic: true },
      { date: '2026-03-02', type: 'eclipse', name: 'Eclipse total lunar', detail: 'Visível na Oceania, Ásia Oriental e Pacífico.', photogenic: true },
      { date: '2026-03-08', type: 'conjunction', name: 'Conjunção Vênus–Saturno', detail: 'Apenas ~1° de separação. Grande alvo de campo largo.', photogenic: true },
      { date: '2026-03-18', type: 'comet', name: 'Cometa 88P/Howell', detail: 'Periélio. Potencial alvo para telescópio.', photogenic: true },
      { date: '2026-04-04', type: 'planet', name: 'Mercúrio em maior elongação', detail: 'Melhor janela do ano para fotografar Mercúrio.', photogenic: true },
      { date: '2026-04-22', type: 'conjunction', name: 'Lua–Júpiter', detail: 'Lua e Júpiter a ~3,5° em Gêmeos, na noite das Líridas.', photogenic: true },
      { date: '2026-05-31', type: 'special', name: 'Lua Azul', detail: 'Segunda lua cheia de maio. 2026 terá 13 luas cheias.', photogenic: true },
      { date: '2026-06-09', type: 'conjunction', name: 'Conjunção Vênus–Júpiter', detail: 'Os dois planetas mais brilhantes a ~1° de distância.', photogenic: true },
      { date: '2026-08-02', type: 'comet', name: 'Cometa 10P/Tempel 2', detail: 'Periélio. Deve atingir magnitude ~8 — alvo viável para o S30.', photogenic: true },
      { date: '2026-08-12', type: 'eclipse', name: 'Eclipse total solar', detail: 'Totalidade: Islândia, Groenlândia, Espanha. Não visível no Brasil.', photogenic: true },
      { date: '2026-09-15', type: 'planet', name: 'Saturno em oposição', detail: 'Melhor época do ano para Saturno e seus anéis.', photogenic: true },
      { date: '2026-10-15', type: 'conjunction', name: 'Conjunção Júpiter–Urano', detail: 'Rara conjunção entre os dois planetas gigantes.', photogenic: true },
      { date: '2026-12-04', type: 'special', name: 'Superlua de dezembro', detail: 'Lua cheia próxima do perigeu — aparece maior e mais brilhante.', photogenic: true },
      { date: '2026-12-24', type: 'special', name: 'Superlua de Natal', detail: 'Lua cheia no perigeu na véspera de Natal.', photogenic: true },
    ],
    2027: [
      { date: '2027-02-06', type: 'eclipse', name: 'Eclipse anular do Sol', detail: '"Anel de fogo" no sul do Chile, Argentina e Uruguai, raspando a costa do Brasil; parcial em boa parte da América do Sul. Use filtro solar!', photogenic: true },
      { date: '2027-02-11', type: 'planet', name: 'Júpiter em oposição', detail: 'Melhor época do ano para Júpiter — maior e mais brilhante, visível a noite toda.', photogenic: true },
      { date: '2027-02-19', type: 'planet', name: 'Marte em oposição', detail: 'Oposição fraca: disco de só ~14", difícil ver detalhes da superfície.', photogenic: true },
      { date: '2027-02-20', type: 'eclipse', name: 'Eclipse lunar penumbral', detail: 'Escurecimento sutil da Lua — pouco fotogênico.', photogenic: false },
      { date: '2027-07-18', type: 'eclipse', name: 'Eclipse lunar penumbral', detail: 'Muito sutil, quase imperceptível.', photogenic: false },
      { date: '2027-08-02', type: 'eclipse', name: 'Eclipse total do Sol', detail: 'Totalidade longa (~6 min) no sul da Espanha, norte da África e Egito. Não visível no Brasil.', photogenic: true },
      { date: '2027-08-17', type: 'eclipse', name: 'Eclipse lunar penumbral', detail: 'Escurecimento sutil da Lua.', photogenic: false },
      { date: '2027-10-18', type: 'planet', name: 'Saturno em oposição', detail: 'Melhor época do ano para Saturno e seus anéis.', photogenic: true },
    ],
  };

  const TYPE_ICON = {
    meteor: '☄️', conjunction: '🪐', eclipse: '🌑', comet: '🌠', planet: '🔭', special: '⭐',
  };
  const TYPE_LABEL = {
    meteor: 'Chuva de meteoros', conjunction: 'Conjunção', eclipse: 'Eclipse',
    comet: 'Cometa', planet: 'Planeta', special: 'Evento especial',
  };

  /** 'AAAA-MM-DD' → Date local ao meio-dia (evita o bug de fuso do new Date('AAAA-MM-DD')). */
  function parseLocalDate(s) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d, 12);
  }

  function moonNote(dateStr) {
    if (!window.Moon) return { text: '', illumination: null };
    // noite do pico: madrugada seguinte
    const d = parseLocalDate(dateStr);
    d.setHours(24 + 2);
    const m = window.Moon.phaseForDate(d);
    let verdict = 'céu escuro';
    if (m.illumination >= 70) verdict = 'Lua atrapalha muito';
    else if (m.illumination >= 35) verdict = 'Lua atrapalha parte da noite';
    return { text: ` Lua ${m.illumination}% (${m.phaseName}) — ${verdict}.`, illumination: m.illumination };
  }

  const cache = {};

  function getYear(year) {
    if (cache[year]) return cache[year];
    const recurring = RECURRING.map((r) => {
      const date = `${year}-${r.md}`;
      if (r.type === 'meteor') {
        const moon = moonNote(date);
        return { date, type: r.type, name: r.name, detail: r.detail + moon.text, photogenic: moon.illumination != null ? moon.illumination < 35 : false };
      }
      return { date, type: r.type, name: r.name, detail: r.detail, photogenic: false };
    });
    const events = recurring.concat(ONE_OFF[year] || []).sort((a, b) => a.date.localeCompare(b.date));
    cache[year] = events;
    return events;
  }

  /** true se o ano tem eventos únicos curados (eclipses, oposições...). */
  function hasCuratedYear(year) {
    return !!ONE_OFF[year];
  }

  function getByMonth(month1based, year) {
    const y = year || new Date().getFullYear();
    const prefix = `${y}-${String(month1based).padStart(2, '0')}`;
    return getYear(y).filter((e) => e.date.startsWith(prefix));
  }

  function getUpcoming(days) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const limit = new Date(today.getTime() + ((days || 30) + 1) * 86400000);
    const years = [today.getFullYear(), today.getFullYear() + 1];
    return years.flatMap(getYear).filter((e) => {
      const d = parseLocalDate(e.date);
      return d >= today && d < limit;
    });
  }

  return { TYPE_ICON, TYPE_LABEL, getYear, getByMonth, getUpcoming, hasCuratedYear, parseLocalDate };
})();
