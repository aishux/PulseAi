/* Small helpers shared by every page: local times, reports written in Markdown, and list filters. */

const escapeHtml = (text) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function inline(text) {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
}

/** Markdown to HTML for reports written by AI agents. Every character is escaped first, so a report cannot run code. */
export function markdown(source) {
  const lines = String(source).replace(/\r/g, '').split('\n'); const out = []; let i = 0;
  const block = (test, clean) => { const got = []; while (i < lines.length && test.test(lines[i])) got.push(clean(lines[i++])); return got; };
  while (i < lines.length) {
    const line = lines[i]; let m;
    if (!line.trim()) { i++; continue; }
    if (/^```/.test(line)) { i++; const code = []; while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]); i++; out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`); continue; }
    if ((m = /^(#{1,6})\s+(.*)/.exec(line))) { i++; const n = Math.min(6, m[1].length + 1); out.push(`<h${n}>${inline(m[2])}</h${n}>`); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { i++; out.push('<hr>'); continue; }
    if (/^>/.test(line)) { out.push(`<blockquote>${block(/^>/, (l) => inline(l.replace(/^>\s?/, ''))).join('<br>')}</blockquote>`); continue; }
    if (/^\s*\|/.test(line)) {
      const rows = block(/^\s*\|/, (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim())));
      const body = rows.filter((r) => !r.every((c) => /^:?-+:?$/.test(c))); const head = body.shift();
      out.push(`<div class="scroll"><table><thead><tr>${head.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`); continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) { out.push(`<ul>${block(/^\s*[-*+]\s+/, (l) => `<li>${inline(l.replace(/^\s*[-*+]\s+/, ''))}</li>`).join('')}</ul>`); continue; }
    if (/^\s*\d+[.)]\s+/.test(line)) { out.push(`<ol>${block(/^\s*\d+[.)]\s+/, (l) => `<li>${inline(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>`).join('')}</ol>`); continue; }
    const words = [inline(lines[i++])]; while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|>|```|\s*\||\s*[-*+]\s|\s*\d+[.)]\s)/.test(lines[i])) words.push(inline(lines[i++]));
    out.push(`<p>${words.join('<br>')}</p>`);
  }
  return out.join('');
}
window.pulseMarkdown = markdown;

for (const box of document.querySelectorAll('[data-markdown]')) { box.innerHTML = markdown(box.textContent); box.hidden = false; }

for (const time of document.querySelectorAll('time[data-ms]')) {
  const date = new Date(Number(time.dataset.ms)); if (Number.isNaN(date.getTime())) continue;
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 864e5);
  const day = days === 0 ? 'Today' : days === 1 ? 'Yesterday' : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  time.dateTime = date.toISOString(); time.title = date.toLocaleString();
  time.innerHTML = `<b>${date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</b>${day}`;
}

/* a filter bar: buttons with data-show and one search box act on the [data-row] items */
for (const bar of document.querySelectorAll('[data-filter]')) {
  const rows = [...document.querySelectorAll('[data-row]')]; const none = document.querySelector('[data-none]');
  const search = bar.querySelector('input'); let show = '';
  const apply = () => {
    const words = search.value.trim().toLowerCase(); let left = 0;
    for (const row of rows) { const ok = (!show || row.dataset.row.split(' ').includes(show)) && row.textContent.toLowerCase().includes(words); row.hidden = !ok; left += ok; }
    if (none) none.hidden = left > 0;
  };
  search.addEventListener('input', apply);
  for (const b of bar.querySelectorAll('button')) {
    const count = b.dataset.show ? rows.filter((r) => r.dataset.row.split(' ').includes(b.dataset.show)).length : rows.length;
    b.append(Object.assign(document.createElement('i'), { textContent: count }));
    b.addEventListener('click', () => { show = b.dataset.show; for (const o of bar.querySelectorAll('button')) o.setAttribute('aria-pressed', o === b); apply(); });
  }
}

for (const b of document.querySelectorAll('[data-open]')) b.addEventListener('click', () => document.getElementById(b.dataset.open).showModal());
for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });

/* before and after photos on one slider */
for (const box of document.querySelectorAll('[data-compare]')) {
  const range = box.querySelector('input[type=range]'); const set = () => box.style.setProperty('--cut', `${range.value}%`);
  range.addEventListener('input', set); set();
  const levels = box.querySelector('input[type=checkbox]'); if (levels) levels.addEventListener('change', () => box.classList.toggle('levels', levels.checked));
}
