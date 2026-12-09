/**
 * Lunar - cálculos da Lua num instante (Astronomy Engine): fase, idade, distância,
 * libração, altura no céu, colongitude, eclipses, maré e próximos eventos.
 * Também traz uma lista de formações (crateras, mares, pousos) com coordenadas
 * selenográficas aproximadas (IAU/USGS), usada pra "destaques" e, depois, pras camadas.
 */
window.Lunar = (function () {
  const SYN = 29.530588;
  const A = () => window.Astronomy;

  // lat, lon (graus; leste +), diâmetro km, tipo: c=cratera, m=mar, p=pouso, o=outro
  const FEATURES = [
    ['Copérnico', 9.6, -20.1, 93, 'c', 'Cratera jovem com paredes em terraços e picos centrais; "monarca da Lua".'],
    ['Tycho', -43.3, -11.2, 85, 'c', 'Cratera jovem (~108 milhões de anos), raios brilhantes que cruzam a Lua cheia.'],
    ['Platão', 51.6, -9.4, 101, 'c', 'Fundo liso e escuro de lava; muda de tom com a luz.'],
    ['Kepler', 8.1, -38.0, 31, 'c', 'Pequena e brilhante, com sistema de raios.'],
    ['Aristarco', 23.7, -47.4, 40, 'c', 'O ponto mais brilhante da Lua; perto do Vale de Schröter.'],
    ['Clávio', -58.4, -14.4, 225, 'c', 'Uma das maiores crateras visíveis, com um arco de crateras menores dentro.'],
    ['Ptolomeu', -9.3, -1.9, 153, 'c', 'Planície murada enorme e rasa no centro do disco.'],
    ['Afonso', -13.4, -3.2, 108, 'c', 'Pico central e manchas escuras de vulcanismo; alvo da Ranger 9.'],
    ['Arzachel', -18.2, -1.9, 96, 'c', 'Terceira da trinca com Ptolomeu e Afonso; pico central marcante.'],
    ['Teófilo', -11.4, 26.4, 100, 'c', 'Paredes em terraços e montanhas centrais altas.'],
    ['Cirilo', -13.2, 24.0, 98, 'c', 'Vizinha mais antiga de Teófilo, já desgastada.'],
    ['Catarina', -18.1, 23.4, 100, 'c', 'Completa a trinca do sudeste com Teófilo e Cirilo.'],
    ['Posidônio', 31.9, 29.9, 95, 'c', 'Cratera inundada na borda do Mar da Serenidade, cheia de sulcos.'],
    ['Langreno', -8.9, 61.1, 132, 'c', 'Grande cratera na borda leste, linda com o Sol nascendo.'],
    ['Petávio', -25.3, 60.4, 177, 'c', 'Fundo rachado por uma grande fenda que sai do centro.'],
    ['Eratóstenes', 14.5, -11.3, 58, 'c', 'Fim dos Montes Apeninos; dá nome a uma era geológica lunar.'],
    ['Arquimedes', 29.7, -4.0, 81, 'c', 'Fundo plano de lava no Mar das Chuvas.'],
    ['Aristóteles', 50.2, 17.4, 87, 'c', 'Grande e terraçada, ao norte, junto de Eudoxo.'],
    ['Eudoxo', 44.3, 16.3, 67, 'c', 'Par de Aristóteles; boa com Sol baixo.'],
    ['Gassendi', -17.6, -40.1, 110, 'c', 'Fundo rachado e pico central, na borda do Mar dos Humores.'],
    ['Grimaldi', -5.2, -68.6, 172, 'c', 'Fundo mais escuro da Lua, perto da borda oeste.'],
    ['Schickard', -44.3, -54.6, 227, 'c', 'Enorme, com fundo de dois tons, a sudoeste.'],
    ['Maginus', -50.0, -6.2, 194, 'c', 'Antiga e erodida, some na Lua cheia.'],
    ['Longomontano', -49.6, -21.7, 145, 'c', 'Grande cratera antiga no sul acidentado.'],
    ['Proclo', 16.1, 46.8, 28, 'c', 'Pequena e muito brilhante, com raios em leque.'],
    ['Cleomedes', 27.6, 56.0, 125, 'c', 'Ao norte do Mar das Crises.'],
    ['Endimião', 53.6, 57.0, 123, 'c', 'Fundo escuro perto da borda nordeste.'],
    ['Atlas', 46.7, 44.4, 87, 'c', 'Par com Hércules, ao nordeste.'],
    ['Hércules', 46.7, 39.1, 69, 'c', 'Par com Atlas; cratera menor no fundo.'],
    ['Manílio', 14.5, 9.1, 39, 'c', 'Brilhante, na borda do Mar dos Vapores.'],
    ['Menelau', 16.3, 16.0, 26, 'c', 'Brilhante, na borda do Mar da Serenidade.'],
    ['Albatênio', -11.2, 4.0, 114, 'c', 'Planície murada ao lado de Ptolomeu.'],
    ['Walter', -33.0, 0.7, 128, 'c', 'Grande cratera do sul, cheia de pequenas crateras.'],
    ['Maurólico', -41.8, 14.0, 114, 'c', 'Antiga e sobreposta, no sul.'],
    ['Stöfler', -41.1, 6.0, 126, 'c', 'Fundo liso parcialmente coberto por Fernélio.'],
    ['Bullialdus', -20.7, -22.2, 61, 'c', 'Cratera "de livro", isolada no Mar das Nuvens.'],
    ['Pitatus', -29.8, -13.5, 106, 'c', 'Cratera inundada com fendas, na borda do Mar das Nuvens.'],
    ['Rupes Recta', -22.1, -7.8, 110, 'o', 'A "Parede Reta": falha de 110 km; aparece escura de manhã e clara à tarde.'],
    ['Sinus Iridum', 44.1, -31.5, 236, 'o', 'A Baía do Arco-Íris: um "cabo de joia" quando o Sol nasce sobre os Montes Jura.'],
    ['Vallis Alpes', 48.5, 3.2, 166, 'o', 'Vale reto que corta os Montes Alpes.'],
    ['Montes Apeninos', 18.9, -3.7, 600, 'o', 'A maior cordilheira da Lua visível, com picos de 5 km.'],
    ['Mare Imbrium', 32.8, -15.6, 1146, 'm', 'Mar das Chuvas: bacia de impacto gigante, cheia de basalto rico em ferro.'],
    ['Mare Serenitatis', 28.0, 17.5, 707, 'm', 'Mar da Serenidade: borda de tom diferente, basaltos de idades diferentes.'],
    ['Mare Tranquillitatis', 8.5, 31.4, 873, 'm', 'Mar da Tranquilidade: basalto rico em titânio (tom azulado na "Lua mineral").'],
    ['Mare Crisium', 17.0, 59.1, 556, 'm', 'Mar das Crises: isolado, oval, perto da borda leste.'],
    ['Mare Fecunditatis', -7.8, 51.3, 909, 'm', 'Mar da Fecundidade.'],
    ['Mare Nectaris', -15.2, 35.5, 333, 'm', 'Mar do Néctar: bacia antiga que dá nome a uma era.'],
    ['Oceanus Procellarum', 18.4, -57.4, 2568, 'm', 'Oceano das Tempestades: o maior mar, rico em tório e potássio (KREEP).'],
    ['Mare Nubium', -21.3, -16.6, 715, 'm', 'Mar das Nuvens.'],
    ['Mare Humorum', -24.4, -38.6, 389, 'm', 'Mar dos Humores: bacia circular a sudoeste.'],
    ['Mare Frigoris', 56.0, 1.4, 1446, 'm', 'Mar do Frio: faixa estreita ao norte.'],
    ['Mare Vaporum', 13.3, 3.6, 245, 'm', 'Mar dos Vapores.'],
    ['Apollo 11', 0.67, 23.47, 0, 'p', 'Primeiro pouso tripulado, 20/07/1969.'],
    ['Apollo 12', -3.01, -23.42, 0, 'p', 'Pouso ao lado da sonda Surveyor 3, 1969.'],
    ['Apollo 14', -3.65, -17.47, 0, 'p', 'Formação Fra Mauro, 1971.'],
    ['Apollo 15', 26.13, 3.63, 0, 'p', 'Vale de Hadley, primeiro jipe lunar, 1971.'],
    ['Apollo 16', -8.97, 15.50, 0, 'p', 'Terras altas de Descartes, 1972.'],
    ['Apollo 17', 20.19, 30.77, 0, 'p', 'Vale de Taurus-Littrow, última missão tripulada, 1972.'],
    ['Luna 9', 7.08, -64.37, 0, 'p', 'Primeiro pouso suave (URSS), 1966.'],
  ].map(([name, lat, lon, km, kind, desc]) => ({ name, lat, lon, km, kind, desc }));

  function norm360(x) { return ((x % 360) + 360) % 360; }
  function norm180(x) { const v = norm360(x); return v > 180 ? v - 360 : v; }

  function phaseName(ph) {
    if (ph < 10 || ph >= 350) return 'Lua nova';
    if (ph < 84) return 'Crescente';
    if (ph < 96) return 'Quarto crescente';
    if (ph < 174) return 'Crescente gibosa';
    if (ph < 186) return 'Lua cheia';
    if (ph < 264) return 'Minguante gibosa';
    if (ph < 276) return 'Quarto minguante';
    return 'Minguante';
  }

  /** Estado da Lua no instante `date`, para o observador {lat, lon, elevation} (opcional). */
  function state(date, obs) {
    const Ast = A();
    const ph = Ast.MoonPhase(date); // 0 nova, 90 qc, 180 cheia, 270 qm
    const ill = Ast.Illumination(Ast.Body.Moon, date);
    const lib = Ast.Libration(date);
    const age = (ph / 360) * SYN;
    const out = {
      date,
      phaseDeg: ph,
      phaseName: phaseName(ph),
      waxing: ph < 180,
      illum: ill.phase_fraction * 100,
      ageDays: age,
      distKm: lib.dist_km,
      diamArcmin: lib.diam_deg * 60,
      libLat: lib.elat,
      libLon: lib.elon,
      // colongitude do Sol (aprox.): 0 = quarto crescente, 90 = cheia, 180 = minguante, 270 = nova
      colong: norm360(ph - 90 - lib.elon),
    };
    // tamanho relativo: perigeu médio ~363.300 km, apogeu ~405.500 km
    out.sizeVsApogee = (405500 / out.distKm - 1) * 100;
    out.isSuper = out.distKm < 361000 && Math.abs(ph - 180) < 15;
    out.isMicro = out.distKm > 404000 && Math.abs(ph - 180) < 15;
    if (obs && Number.isFinite(Number(obs.lat)) && Number.isFinite(Number(obs.lon)) && obs.lat !== null && obs.lat !== '') {
      obs = Object.assign({}, obs, { lat: Number(obs.lat), lon: Number(obs.lon), elevation: Number(obs.elevation) || 0 });
      const o = new Ast.Observer(obs.lat, obs.lon, obs.elevation || 0);
      const eq = Ast.Equator(Ast.Body.Moon, date, o, true, true);
      const hor = Ast.Horizon(date, o, eq.ra, eq.dec, 'normal');
      out.alt = hor.altitude;
      out.az = hor.azimuth;
      out.topoDistKm = eq.dist * 149597870.7;
    }
    return out;
  }

  /** Bordas dia/noite em longitude selenográfica. */
  function terminators(st) {
    const sunrise = norm180(-st.colong); // terminador da manhã (Lua crescendo)
    const sunset = norm180(180 - st.colong); // terminador da tarde (Lua minguando)
    return { sunrise, sunset };
  }

  /** Formações perto do terminador visível (melhor relevo). */
  function highlights(st, max) {
    const t = terminators(st);
    const lineLon = st.waxing ? t.sunrise : t.sunset;
    if (st.illum > 97 || st.illum < 3) return [];
    return FEATURES
      .filter((f) => f.kind !== 'p' && f.kind !== 'm')
      .map((f) => {
        const dl = Math.abs(norm180(f.lon - lineLon)) * Math.cos((f.lat * Math.PI) / 180);
        // só o lado iluminado logo após a linha
        const lit = st.waxing ? norm180(f.lon - lineLon) > -2 : norm180(lineLon - f.lon) > -2;
        return { f, dl, lit };
      })
      .filter((x) => x.lit && x.dl < 14 && Math.abs(x.f.lon) < 80)
      .sort((a, b) => a.dl - b.dl || b.f.km - a.f.km)
      .slice(0, max || 6)
      .map((x) => x.f);
  }

  /** Eclipse lunar em andamento em `date`, ou null. */
  function eclipseAt(date) {
    const Ast = A();
    const e = Ast.SearchLunarEclipse(new Date(date.getTime() - 2 * 86400000));
    const peak = e.peak.date;
    const dtMin = (date - peak) / 60000;
    if (Math.abs(dtMin) > e.sd_penum) return null;
    let stage = 'penumbral';
    if (e.sd_total && Math.abs(dtMin) <= e.sd_total) stage = 'total';
    else if (e.sd_partial && Math.abs(dtMin) <= e.sd_partial) stage = 'parcial';
    const mk = (m) => (m ? new Date(peak.getTime() + m * 60000) : null);
    return {
      kind: e.kind, // 'penumbral' | 'partial' | 'total'
      stage,
      peak,
      minutesFromPeak: dtMin,
      contacts: {
        p1: mk(-e.sd_penum), u1: e.sd_partial ? mk(-e.sd_partial) : null, u2: e.sd_total ? mk(-e.sd_total) : null,
        u3: e.sd_total ? mk(e.sd_total) : null, u4: e.sd_partial ? mk(e.sd_partial) : null, p4: mk(e.sd_penum),
      },
    };
  }

  const ECL_KIND = { penumbral: 'penumbral', partial: 'parcial', total: 'total' };

  /** Tipo de maré pela fase (as marés vivas chegam ~1-2 dias depois da Lua nova/cheia). */
  function tideKind(st) {
    const d = Math.min(Math.abs(st.phaseDeg - 0), Math.abs(st.phaseDeg - 180), Math.abs(st.phaseDeg - 360));
    if (d < 30) return { cls: 'viva', name: 'Maré de sizígia (maré viva)', txt: 'Sol, Terra e Lua quase alinhados: as forças somam e a maré varia mais (preamar mais alta, baixa-mar mais baixa).' };
    if (Math.abs(d - 90) < 30) return { cls: 'morta', name: 'Maré de quadratura (maré morta)', txt: 'Sol e Lua em ângulo reto: as forças se cancelam em parte e a maré varia pouco.' };
    return { cls: 'media', name: 'Maré intermediária', txt: 'Entre a maré viva e a maré morta.' };
  }

  // pontos de litoral pra curva de maré (Open-Meteo Marine)
  const COASTS = [
    ['Santos (SP)', -23.99, -46.30], ['Ubatuba (SP)', -23.45, -45.05], ['Rio de Janeiro', -22.99, -43.19],
    ['Vitória (ES)', -20.30, -40.27], ['Salvador (BA)', -13.01, -38.53], ['Recife (PE)', -8.12, -34.89],
    ['Fortaleza (CE)', -3.71, -38.47], ['São Luís (MA)', -2.48, -44.25], ['Florianópolis (SC)', -27.60, -48.43],
    ['Paranaguá (PR)', -25.55, -48.30], ['Tramandaí (RS)', -29.98, -50.11], ['Antofagasta (Chile)', -23.65, -70.41],
    ['Valparaíso (Chile)', -33.03, -71.63], ['Puerto Madryn (Argentina)', -42.77, -65.02],
  ].map(([name, lat, lon]) => ({ name, lat, lon }));

  function nearestCoast(lat, lon) {
    if (lat == null) return COASTS[0];
    let best = COASTS[0]; let bd = Infinity;
    COASTS.forEach((c) => { const d = (c.lat - lat) ** 2 + ((c.lon - lon) * Math.cos((lat * Math.PI) / 180)) ** 2; if (d < bd) { bd = d; best = c; } });
    return best;
  }

  /** Curva de maré (nível do mar, m) do dia local da foto. → {times:[Date], levels:[m], coast} */
  async function tideCurve(coast, date) {
    const pad = (n) => String(n).padStart(2, '0');
    const day = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const d0 = new Date(date.getTime() - 12 * 3600000);
    const d1 = new Date(date.getTime() + 12 * 3600000);
    const url = `https://marine-api.open-meteo.com/v1/marine?latitude=${coast.lat}&longitude=${coast.lon}&hourly=sea_level_height_msl&start_date=${day(d0)}&end_date=${day(d1)}&timezone=GMT`;
    const r = await fetch(url);
    if (!r.ok) throw new Error('maré indisponível');
    const j = await r.json();
    const times = (j.hourly && j.hourly.time || []).map((t) => new Date(t + 'Z'));
    const levels = (j.hourly && j.hourly.sea_level_height_msl) || [];
    const pts = times.map((t, i) => ({ t, v: levels[i] })).filter((p) => p.v != null && Math.abs(p.t - date) <= 12.5 * 3600000);
    if (pts.length < 6) throw new Error('sem dados de maré para esse ponto');
    return { coast, pts };
  }

  /** Próximos eventos a partir de `from`. */
  function upcoming(from) {
    const Ast = A();
    const out = { quarters: [], eclipses: [], supermoons: [] };
    let q = Ast.SearchMoonQuarter(from);
    for (let i = 0; i < 4; i++) { out.quarters.push({ quarter: q.quarter, date: q.time.date }); q = Ast.NextMoonQuarter(q); }
    let e = Ast.SearchLunarEclipse(from);
    for (let i = 0; i < 3; i++) { out.eclipses.push({ kind: e.kind, peak: e.peak.date, total: e.sd_total }); e = Ast.NextLunarEclipse(e.peak); }
    // superluas: luas cheias a menos de 361.000 km, nos próximos 2 anos
    let fq = Ast.SearchMoonPhase(180, from, 800);
    for (let i = 0; i < 26 && fq && out.supermoons.length < 3; i++) {
      const lib = Ast.Libration(fq.date);
      if (lib.dist_km < 361000) out.supermoons.push({ date: fq.date, distKm: lib.dist_km });
      fq = Ast.SearchMoonPhase(180, new Date(fq.date.getTime() + 86400000), 40);
    }
    return out;
  }

  const QUARTER_NAME = ['Lua nova', 'Quarto crescente', 'Lua cheia', 'Quarto minguante'];

  return { FEATURES, COASTS, QUARTER_NAME, ECL_KIND, SYN, state, terminators, highlights, eclipseAt, tideKind, nearestCoast, tideCurve, upcoming, phaseName, norm180 };
})();
