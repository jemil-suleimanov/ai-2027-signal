const $ = id => document.getElementById(id);
const updateFields = ['date','title','score','verdict','confidence','capabilities','automation','compute','geopolitics','model','model_note','scenario_marker','scenario_date','reality_marker','body','sources'];
const scoreFields = ['score','capabilities','automation','compute','geopolitics'];
const textFields = ['date','title','verdict','confidence','model','model_note','scenario_marker','scenario_date','reality_marker','body'];
const verdicts = new Set(['materially behind','behind','near','ahead','materially ahead']);
const confidenceLevels = new Set(['low','medium','high']);
const sourceKinds = new Set(['Scenario reference','Government source','Independent research','News reporting','Research paper','First-party','Other source']);
const freshnessGraceDays = 10;
const publishedUpdatesUrl = 'https://github.com/jemil-suleimanov/ai-2027-signal/tree/main/content/updates';

function versionedUpdatesUrl() {
  const version = document.querySelector?.('meta[name="updates-version"]')?.content;
  return `./data/updates.json${version ? `?v=${version}` : ''}`;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeSourceUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : publishedUpdatesUrl;
  } catch {
    return publishedUpdatesUrl;
  }
}

function setBusy(isBusy) {
  for (const id of ['score-note','tracks','history','updates']) $(id).setAttribute('aria-busy', String(isBusy));
}

function isRealDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function hasValidShape(data) {
  if (!Array.isArray(data)) return false;

  const today = new Date().toISOString().slice(0, 10);
  const dates = new Set();
  return data.every((update, index) => {
    if (!update || typeof update !== 'object' || Array.isArray(update)) return false;
    if (!updateFields.every(field => field in update)) return false;
    if (!textFields.every(field => typeof update[field] === 'string' && update[field].trim())) return false;
    if (!scoreFields.every(field => Number.isInteger(update[field]) && update[field] >= 0 && update[field] <= 100)) return false;
    if (!isRealDate(update.date) || update.date > today || dates.has(update.date)) return false;
    if (index && data[index - 1].date <= update.date) return false;
    if (!verdicts.has(update.verdict) || !confidenceLevels.has(update.confidence)) return false;
    const sourceUrls = new Set();
    if (!Array.isArray(update.sources) || !update.sources.length || !update.sources.every(source => {
      if (!source || typeof source !== 'object' || Array.isArray(source)) return false;
      if (typeof source.title !== 'string' || !source.title.trim() || typeof source.url !== 'string' || !sourceKinds.has(source.kind)) return false;
      try {
        const url = new URL(source.url);
        if (url.protocol !== 'https:' || url.username || url.password || sourceUrls.has(url.href)) return false;
        sourceUrls.add(url.href);
        return true;
      } catch {
        return false;
      }
    })) return false;

    dates.add(update.date);
    return true;
  });
}

function formatAssessmentDate(date) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', { day:'numeric', month:'long', year:'numeric' });
}

function formatSourceCount(count) {
  return `${count} ${count === 1 ? 'source' : 'sources'}`;
}

function renderFreshness(date) {
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const assessmentDay = Date.parse(`${date}T00:00:00Z`);
  const ageInDays = Math.max(0, Math.floor((today - assessmentDay) / 86400000));
  const isOverdue = ageInDays > freshnessGraceDays;

  $('freshness').dataset.freshness = isOverdue ? 'overdue' : 'current';
  $('freshness-label').textContent = isOverdue ? 'Update overdue' : 'Updated weekly';
  $('freshness').setAttribute(
    'title',
    `Latest assessment: ${formatAssessmentDate(date)} (${ageInDays} ${ageInDays === 1 ? 'day' : 'days'} ago)`
  );
}

function renderFreshnessUnavailable() {
  $('freshness').dataset.freshness = 'unavailable';
  $('freshness-label').textContent = 'Update status unavailable';
  $('freshness').removeAttribute('title');
}

function describeScoreChange(data) {
  if (data.length < 2) return 'First assessment';

  const delta = data[0].score - data[1].score;
  const previousDate = formatAssessmentDate(data[1].date);
  if (delta === 0) return `No score change vs ${previousDate}`;

  const points = Math.abs(delta);
  return `${delta > 0 ? 'Up' : 'Down'} ${points} ${points === 1 ? 'point' : 'points'} vs ${previousDate}`;
}

function describeTrackChange(current, previous) {
  if (previous === undefined) return null;

  const delta = current - previous;
  if (delta === 0) return { text: '0', direction: 'same', label: 'unchanged from previous assessment' };

  const points = Math.abs(delta);
  return {
    text: `${delta > 0 ? '+' : '−'}${points}`,
    direction: delta > 0 ? 'up' : 'down',
    label: `${delta > 0 ? 'up' : 'down'} ${points} ${points === 1 ? 'point' : 'points'} from previous assessment`
  };
}

function renderHistory(data) {
  const history = [...data].reverse();
  const width = 600;
  const chartTop = 28;
  const chartBottom = 138;
  const chartLeft = 42;
  const chartRight = 558;
  const x = index => history.length === 1
    ? width / 2
    : chartLeft + (index * (chartRight - chartLeft) / (history.length - 1));
  const y = score => chartBottom - (score / 100 * (chartBottom - chartTop));
  const points = history.map((update, index) => `${x(index)},${y(update.score)}`).join(' ');

  $('history-summary').textContent = history.length === 1
    ? 'First published assessment'
    : `${history.length} published assessments · ${history[0].score} → ${history.at(-1).score}`;
  $('history').innerHTML = `
    <svg class="history-chart" viewBox="0 0 ${width} 170" aria-hidden="true" focusable="false">
      <line class="history-grid" x1="${chartLeft}" y1="${y(100)}" x2="${chartRight}" y2="${y(100)}"></line>
      <line class="history-grid" x1="${chartLeft}" y1="${y(50)}" x2="${chartRight}" y2="${y(50)}"></line>
      <line class="history-grid" x1="${chartLeft}" y1="${y(0)}" x2="${chartRight}" y2="${y(0)}"></line>
      <text class="history-axis" x="4" y="${y(100) + 4}">100</text>
      <text class="history-axis" x="10" y="${y(50) + 4}">50</text>
      <text class="history-axis" x="16" y="${y(0) + 4}">0</text>
      ${history.length > 1 ? `<polyline class="history-line" points="${points}"></polyline>` : ''}
      ${history.map((update, index) => `
        <g class="history-point">
          <circle cx="${x(index)}" cy="${y(update.score)}" r="5"></circle>
          <text x="${x(index)}" y="${y(update.score) - 12}" text-anchor="middle">${escapeHtml(update.score)}</text>
        </g>
      `).join('')}
    </svg>
    <ol class="history-values" aria-label="Published scenario alignment scores">
      ${history.map(update => `<li><a href="#update-${escapeHtml(update.date)}"><time datetime="${escapeHtml(update.date)}">${escapeHtml(formatAssessmentDate(update.date))}</time><b>${escapeHtml(update.score)}/100</b></a></li>`).join('')}
    </ol>
    <p class="history-note">Published editorial assessments, shown on the full 0–100 scale. This is a record, not a forecast. Choose a date to read its evidence.</p>
  `;
}

function renderUnavailable(title, message) {
  renderFreshnessUnavailable();
  $('score').textContent = '—';
  $('verdict').textContent = 'unavailable';
  delete $('verdict').dataset.verdict;
  $('confidence').textContent = 'data unavailable';
  $('meter').style.width = '0%';
  $('alignment-meter').removeAttribute('aria-valuenow');
  $('alignment-meter').setAttribute('aria-valuetext', 'Assessment unavailable');
  $('score-note').hidden = false;
  $('score-note').textContent = message;
  $('week-title').textContent = title;
  $('model').textContent = 'Tracker status';
  $('model-note').textContent = message;
  $('updated').textContent = 'Reload this page to retry';
  $('scenario-marker').textContent = 'Latest scenario milestone unavailable';
  $('scenario-date').textContent = '';
  $('reality-marker').textContent = 'Latest observation unavailable';
  $('tracks').innerHTML = `
    <div class="track"><div><span>Track data unavailable</span><b>—</b></div><div class="track-meter"></div></div>
  `;
  $('history-summary').textContent = 'Assessment history unavailable';
  $('history').innerHTML = '<p class="history-note">Published score history could not be loaded.</p>';
  $('updates').innerHTML = `
    <article class="update" aria-labelledby="update-unavailable-title">
      <div class="update-meta"><span>Data status</span></div>
      <div><h3 id="update-unavailable-title">${title}</h3><p>${message}</p>
        <div class="sources"><a href="${publishedUpdatesUrl}" target="_blank" rel="noreferrer">View published updates<span aria-hidden="true"> ↗</span><span class="visually-hidden"> (opens in new tab)</span></a></div>
      </div>
      <div class="mini-score"><b>—</b><span>unavailable</span></div>
    </article>
  `;
}

let selectedHistoryUpdate = '';
let selectedHistoryLink = null;

function focusRequestedUpdate(hash = location.hash) {
  let requestedUpdate = '';
  try {
    requestedUpdate = decodeURIComponent(hash.slice(1));
  } catch {}
  if (!/^update-\d{4}-\d{2}-\d{2}$/.test(requestedUpdate)) return false;

  const target = document.getElementById(requestedUpdate);
  if (!target) return false;
  if (selectedHistoryUpdate && selectedHistoryUpdate !== requestedUpdate) {
    const previousDisclosure = document.getElementById(selectedHistoryUpdate)?.querySelector?.('details');
    if (previousDisclosure) previousDisclosure.open = false;
  }
  const disclosure = target.querySelector?.('details');
  if (disclosure) disclosure.open = true;
  selectedHistoryUpdate = requestedUpdate;
  target.focus({ preventScroll: true });
  target.scrollIntoView();
  return true;
}

function focusRequestedSources(hash = location.hash) {
  let requestedSources = '';
  try {
    requestedSources = decodeURIComponent(hash.slice(1));
  } catch {}
  if (!/^sources-\d{4}-\d{2}-\d{2}$/.test(requestedSources)) return false;

  const target = document.getElementById(requestedSources);
  const requestedUpdate = requestedSources.replace('sources-', 'update-');
  const article = document.getElementById(requestedUpdate);
  if (!target || !article) return false;
  if (selectedHistoryUpdate && selectedHistoryUpdate !== requestedUpdate) {
    const previousDisclosure = document.getElementById(selectedHistoryUpdate)?.querySelector?.('details');
    if (previousDisclosure) previousDisclosure.open = false;
  }
  const disclosure = article.querySelector?.('details');
  if (disclosure) disclosure.open = true;
  selectedHistoryUpdate = requestedUpdate;
  target.focus({ preventScroll: true });
  target.scrollIntoView();
  return true;
}

function focusRequestedFragment(hash = location.hash) {
  return focusRequestedUpdate(hash) || focusRequestedSources(hash);
}

function restoreHistoryIndex() {
  if (!selectedHistoryUpdate) return;
  if (location.hash && (location.hash !== '#timeline' || history.state?.signalHistoryIndex !== true)) return;

  const disclosure = document.getElementById(selectedHistoryUpdate)?.querySelector?.('details');
  if (disclosure) disclosure.open = false;
  selectedHistoryUpdate = '';
  const returnLink = selectedHistoryLink;
  if (!location.hash) {
    returnLink?.focus({ preventScroll: true });
    return;
  }
  // Fragment navigation resets native focus after popstate. Restore it once
  // that navigation has finished, unless the visitor has already moved on.
  setTimeout(() => {
    if (location.hash === '#timeline' && history.state?.signalHistoryIndex === true && !selectedHistoryUpdate) {
      returnLink?.focus({ preventScroll: true });
    }
  }, 0);
}

function restoreHistoryNavigation() {
  if (!focusRequestedFragment()) restoreHistoryIndex();
}

function focusHistoryLink(event) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest?.('a[href^="#update-"]');
  const hash = link?.getAttribute('href');
  if (!hash) return;

  event.preventDefault();
  selectedHistoryLink = link;
  if (location.hash === '#timeline') {
    // Mark this specific entry; ordinary clicks on Timeline should not steal focus.
    history.replaceState({ ...history.state, signalHistoryIndex: true }, '');
  }
  if (location.hash !== hash) history.pushState(null, '', hash);
  focusRequestedUpdate(hash);
}

function renderUpdateContent(update) {
  return `${update.body.split('\n\n').map(p => `<p>${escapeHtml(p)}</p>`).join('')}
    <div id="sources-${escapeHtml(update.date)}" class="sources" tabindex="-1" aria-label="Sources">${update.sources.map(s => {
      return `<a href="${escapeHtml(safeSourceUrl(s.url))}" target="_blank" rel="noreferrer"><span class="source-kind">${escapeHtml(s.kind)}</span><span>${escapeHtml(s.title)}<span aria-hidden="true"> ↗</span><span class="visually-hidden"> (opens in new tab)</span></span></a>`;
    }).join('')}</div>`;
}

function renderUpdates(data) {
  const latest = data[0];

  renderFreshness(latest.date);

  $('score').textContent = latest.score;
  $('verdict').textContent = latest.verdict;
  $('verdict').dataset.verdict = latest.verdict;
  $('confidence').textContent = `Evidence confidence: ${latest.confidence}`;
  $('meter').style.width = `${latest.score}%`;
  $('alignment-meter').setAttribute('aria-valuenow', String(latest.score));
  $('alignment-meter').setAttribute('aria-valuetext', `${latest.score} out of 100 — ${latest.verdict}`);
  $('score-note').hidden = true;
  $('week-title').textContent = latest.title;
  $('model').textContent = latest.model;
  $('model-note').textContent = latest.model_note;
  $('updated').textContent = `Assessment · ${formatAssessmentDate(latest.date)} · ${describeScoreChange(data)}`;
  $('scenario-marker').textContent = latest.scenario_marker;
  $('scenario-date').textContent = latest.scenario_date;
  $('reality-marker').textContent = latest.reality_marker;

  const trackNames = { capabilities:'Model capabilities', automation:'AI R&D automation', compute:'Compute scale-up', geopolitics:'Race dynamics' };
  const trackChangeNote = data[1]
    ? '<p class="tracks-note">Track score <span aria-hidden="true">·</span> change vs previous assessment</p>'
    : '';
  $('tracks').innerHTML = trackChangeNote + Object.entries(trackNames).map(([key, label]) => {
    const change = describeTrackChange(latest[key], data[1]?.[key]);
    const changeMarkup = change
      ? `<small class="track-delta" data-direction="${change.direction}" aria-hidden="true">${change.text}</small>`
      : '';
    const valueText = `${latest[key]} out of 100${change ? `, ${change.label}` : ''}`;
    return `
      <div class="track"><div><span>${label}</span><span class="track-reading"><b>${escapeHtml(latest[key])}</b>${changeMarkup}</span></div><div class="track-meter" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${escapeHtml(latest[key])}" aria-valuetext="${escapeHtml(valueText)}"><i style="width:${escapeHtml(latest[key])}%"></i></div></div>
    `;
  }).join('');

  renderHistory(data);

  $('updates').innerHTML = data.map((update, index) => `
    <article id="update-${escapeHtml(update.date)}" class="update ${index ? '' : 'latest'}" tabindex="-1" aria-labelledby="update-title-${escapeHtml(update.date)}">
      <div class="update-meta"><time datetime="${escapeHtml(update.date)}">${escapeHtml(update.date)}</time><span>${index ? 'Archive' : 'Latest signal'}</span>${index ? '' : `<a class="source-jump" href="#sources-${escapeHtml(update.date)}">${escapeHtml(formatSourceCount(update.sources.length))} <span aria-hidden="true">↓</span></a>`}</div>
      ${index
        ? `<details class="update-details"><summary><h3 id="update-title-${escapeHtml(update.date)}">${escapeHtml(update.title)}</h3></summary><div class="update-details-body">${renderUpdateContent(update)}</div></details>`
        : `<div><h3 id="update-title-${escapeHtml(update.date)}">${escapeHtml(update.title)}</h3>${renderUpdateContent(update)}</div>`}
      <div class="mini-score"><b>${escapeHtml(update.score)}</b><span>${escapeHtml(update.verdict)}</span></div>
    </article>
  `).join('');

  focusRequestedFragment();
}

async function loadUpdates() {
  // Generated HTML contains the latest published fallback. Mark it busy only
  // once enhancement starts so the no-JavaScript state remains truthful.
  setBusy(true);
  const controller = new AbortController();
  // Bound both the response wait and body download; reuse the honest error state.
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(versionedUpdatesUrl(), { signal: controller.signal });
    if (!response.ok) throw new Error(`Updates request failed with ${response.status}`);

    const data = await response.json();
    if (!hasValidShape(data)) throw new Error('Updates data has an invalid shape');

    if (!data.length) {
      renderUnavailable(
        'No assessment published yet',
        'The tracker will display its first evidence-led assessment here once it is available.'
      );
      return;
    }

    renderUpdates(data);
  } catch (error) {
    console.error('Could not load weekly assessments.', error);
    renderUnavailable(
      'Assessment temporarily unavailable',
      'The latest assessment could not be loaded. Please retry shortly or inspect the published updates in the repository.'
    );
  } finally {
    clearTimeout(timeout);
    setBusy(false);
  }
}

window.addEventListener('hashchange', restoreHistoryNavigation);
window.addEventListener('popstate', restoreHistoryNavigation);
$('history').addEventListener('click', focusHistoryLink);
void loadUpdates();
