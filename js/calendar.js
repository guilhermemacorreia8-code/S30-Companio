/**
 * GCal - "Adicionar ao Google Agenda": monta o link que abre o Google Agenda com o evento
 * já preenchido (título, horário, descrição, local). Não precisa de login nem de permissão
 * no app: o próprio Google Agenda pede pra salvar, e os lembretes padrão da sua agenda valem.
 */
window.GCal = (function () {
  const pad = (n) => String(n).padStart(2, '0');
  const utc = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
  const day = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;

  /** ev: {title, start: Date, end?: Date, allDay?: bool, details?, location?} → URL */
  function link(ev) {
    let dates;
    if (ev.allDay) {
      const s = new Date(ev.start.getFullYear(), ev.start.getMonth(), ev.start.getDate());
      const e = ev.end ? new Date(ev.end.getFullYear(), ev.end.getMonth(), ev.end.getDate() + 1) : new Date(s.getFullYear(), s.getMonth(), s.getDate() + 1);
      dates = `${day(s)}/${day(e)}`;
    } else {
      dates = `${utc(ev.start)}/${utc(ev.end || new Date(ev.start.getTime() + 3600e3))}`;
    }
    const q = new URLSearchParams({ action: 'TEMPLATE', text: ev.title, dates });
    if (ev.details) q.set('details', ev.details.slice(0, 1500));
    if (ev.location) q.set('location', ev.location);
    return 'https://calendar.google.com/calendar/render?' + q.toString();
  }

  const escA = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

  /** Botão-link pronto (abre em nova aba). */
  function button(ev, label, cls) {
    return `<a class="${cls || 'btn-secondary pv-inline'} gcal-btn" href="${escA(link(ev))}" target="_blank" rel="noopener" title="Adicionar ao Google Agenda" aria-label="Adicionar ao Google Agenda">📅${label === '' ? '' : ' ' + escA(label || 'Google Agenda')}</a>`;
  }

  return { link, button };
})();
