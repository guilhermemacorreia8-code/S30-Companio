/**
 * Wiki - busca resumo tipo enciclopédia pra um objeto, via API pública da
 * Wikipedia (REST summary endpoint, com CORS liberado). Tenta PT primeiro,
 * cai pra EN se não achar.
 */
window.Wiki = (function () {
  async function fetchSummary(title, lang) {
    try {
      const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`;
      const res = await fetch(url);
      if (!res.ok) return null;
      const data = await res.json();
      if (data.type === 'disambiguation' || !data.extract) return null;
      if (!isAstro(data.extract + ' ' + (data.description || ''))) return null; // ex.: "M8" é um carro blindado
      return {
        extract: data.extract,
        pageUrl: data.content_urls && data.content_urls.desktop ? data.content_urls.desktop.page : null,
        lang,
      };
    } catch (err) {
      return null;
    }
  }

  /**
   * Tenta uma lista de nomes candidatos (ex: catálogo, depois nome comum),
   * primeiro em português, depois em inglês.
   */
  /** O texto fala de astronomia? (protege de homônimos: M8 carro, M16 fuzil, M101 bomba…) */
  const ASTRO = /nebulos|nebula|gal[áa]xi|galax|estrel|\bstars?\b|constela|aglomerad|cluster|anos[- ]luz|light[- ]years?|messier|\bngc\b|astron[oô]m|supernova|planet|sat[ée]lite natural|lua\b|moon|sistema solar|solar system|cometa|comet|via l[áa]ctea|milky way|magnitude|asterism/i;
  function isAstro(text) { return !!text && ASTRO.test(text); }

  /** "M8" → "Messier 8" (o título "M8" na Wikipédia costuma ser outra coisa). */
  function expand(name) {
    const m = /^M\s?(\d{1,3})$/i.exec(String(name).trim());
    if (m) return ['Messier ' + m[1], name];
    return /\d/.test(name) ? [name] : [name, name + ' (planeta)'];
  }

  async function fetchBestSummary(candidateNames) {
    const names = [...new Set(candidateNames.filter(Boolean).flatMap(expand))];
    for (const name of names) {
      const pt = await fetchSummary(name, 'pt');
      if (pt) return pt;
    }
    for (const name of names) {
      const en = await fetchSummary(name, 'en');
      if (en) return en;
    }
    return null;
  }

  return { fetchBestSummary, isAstro };
})();
