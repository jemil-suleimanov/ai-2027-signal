import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { describeSource, resolveSourceUrl, sourceKinds } from './source-provenance.mjs';
import { invalidXmlLine } from './xml-text.mjs';

const root = new URL('..', import.meta.url).pathname;
const dist = join(root, 'dist');
const versionedAssets = ['assets/styles.css', 'assets/resilience.css', 'assets/app.js'];
let failures = 0;

function fail(message) {
  console.error(`dist: ${message}`);
  failures++;
}

async function read(path) {
  try {
    return await readFile(join(dist, path));
  } catch {
    fail(`missing generated file: ${path}`);
    return null;
  }
}

const indexBuffer = await read('index.html');
const updatesBuffer = await read('data/updates.json');
const feedBuffer = await read('feed.xml');
const sitemapBuffer = await read('sitemap.xml');
const robotsBuffer = await read('robots.txt');
const stylesBuffer = await read('assets/styles.css');
const resilienceBuffer = await read('assets/resilience.css');

if (stylesBuffer) {
  const styles = stylesBuffer.toString('utf8');
  if (!styles.includes('html{scroll-behavior:auto}')) {
    fail('same-page navigation must not impose animated scrolling');
  }
  if (styles.includes('html{scroll-behavior:smooth}')) {
    fail('same-page navigation must not delay long evidence jumps');
  }
}

function relativeLuminance(hex) {
  const channels = hex.slice(1).match(/../g).map(value => {
    const channel = Number.parseInt(value, 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(first, second) {
  const luminances = [relativeLuminance(first), relativeLuminance(second)].sort((a, b) => b - a);
  return (luminances[0] + 0.05) / (luminances[1] + 0.05);
}

function cssPixelValue(css, selector, property) {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const block = css.match(new RegExp(`${escapedSelector}\\s*\\{([^}]*)\\}`))?.[1];
  return Number(block?.match(new RegExp(`${property}:\\s*([0-9.]+)px`))?.[1]);
}

if (indexBuffer) {
  const html = indexBuffer.toString('utf8');

  for (const fontHost of ['fonts.googleapis.com', 'fonts.gstatic.com']) {
    if (html.includes(fontHost)) fail(`index.html must not request fonts from ${fontHost}`);
  }

  const expectedContentSecurityPolicy = "default-src 'self'; base-uri 'none'; connect-src 'self'; font-src 'self'; form-action 'none'; frame-src 'none'; img-src 'self' data:; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'";
  const contentSecurityPolicies = [...html.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]+)" \/>/g)];
  if (contentSecurityPolicies.length !== 1 || contentSecurityPolicies[0][1] !== expectedContentSecurityPolicy) {
    fail('index.html must set exactly one approved Content Security Policy');
  }

  const referrerPolicies = [...html.matchAll(/<meta name="referrer" content="([^"]+)" \/>/g)];
  if (referrerPolicies.length !== 1 || referrerPolicies[0][1] !== 'no-referrer') {
    fail('index.html must set exactly one no-referrer policy');
  }

  const updatesVersions = [...html.matchAll(/<meta name="updates-version" content="([a-f0-9]{12})" \/>/g)];
  if (updatesVersions.length !== 1) {
    fail('index.html must contain exactly one 12-character assessment-data version');
  } else if (updatesBuffer) {
    const expected = createHash('sha256').update(updatesBuffer).digest('hex').slice(0, 12);
    if (updatesVersions[0][1] !== expected) {
      fail('assessment-data version must match data/updates.json contents');
    }
  }

  const structuredDataMatches = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  if (structuredDataMatches.length !== 1) {
    fail('index.html must contain exactly one JSON-LD block');
  } else {
    try {
      const structuredData = JSON.parse(structuredDataMatches[0][1]);
      if (structuredData['@context'] !== 'https://schema.org') fail('JSON-LD must use the schema.org context');
      if (structuredData['@type'] !== 'WebSite') fail('JSON-LD must describe the site as a WebSite');
      if (structuredData.url !== 'https://jemil-suleimanov.github.io/ai-2027-signal/') fail('JSON-LD URL must match the canonical site URL');
      if (structuredData.inLanguage !== 'en') fail('JSON-LD language must match the English site');
      if (structuredData.isAccessibleForFree !== true) fail('JSON-LD must describe the site as freely accessible');
    } catch {
      fail('index.html JSON-LD is not valid JSON');
    }
  }

  for (const asset of versionedAssets) {
    const escapedAsset = asset.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matches = [...html.matchAll(new RegExp(`${escapedAsset}\\?v=([a-f0-9]{12})`, 'g'))];
    if (matches.length !== 1) {
      fail(`${asset} must have exactly one 12-character content version`);
      continue;
    }

    const contents = await read(asset);
    if (!contents) continue;
    const expected = createHash('sha256').update(contents).digest('hex').slice(0, 12);
    if (matches[0][1] !== expected) fail(`${asset} content version does not match its generated file`);
  }

  const localReferences = [...html.matchAll(/(?:href|src)="([^"#][^"]*)"/g)]
    .map(([, reference]) => reference)
    .filter(reference => !/^(?:https?:|data:)/.test(reference));

  for (const reference of new Set(localReferences)) {
    const path = reference.split(/[?#]/, 1)[0];
    if (path && !(await read(path))) fail(`broken local asset reference: ${reference}`);
  }

  for (const requiredMarkup of [
    '<main id="main-content" tabindex="-1">',
    '<a class="brand" href="#main-content"><span class="brand-mark" aria-hidden="true">27</span><span>AI 2027 Signal</span></a>',
    '<nav aria-label="Primary navigation">',
    '<div id="freshness" class="eyebrow" data-freshness="unknown">',
    '<span id="freshness-label" role="status" aria-live="polite">',
    '<a class="source-link" href="https://ai-2027.com/" target="_blank" rel="noreferrer">Read the scenario<span aria-hidden="true"> ↗</span><span class="visually-hidden"> (opens in new tab)</span></a>',
    '<a class="footer-link" href="https://github.com/jemil-suleimanov/ai-2027-signal" target="_blank" rel="noreferrer">Source on GitHub<span aria-hidden="true"> ↗</span><span class="visually-hidden"> (opens in new tab)</span></a>',
    'public assessment archive · <a class="footer-link" href="feed.xml">Subscribe via RSS / Atom ↗</a>',
    'role="progressbar" aria-label="Overall scenario alignment"',
    'aria-labelledby="timeline-heading"',
    '<div class="timeline-card" role="group" aria-label="Scenario milestone compared with observed evidence">',
    'The dated scenario milestone and the latest public evidence, side by side. Scores express editorial alignment, not probability.',
    'aria-labelledby="evidence-heading"',
    'Publisher labels describe provenance, not claim truth; the text distinguishes lab-reported claims, independent evidence and editorial inference.',
    'aria-labelledby="method-heading"',
    'Track scores inform the overall assessment but are not mechanically averaged, and the verdict is an editorial summary rather than a fixed score band.'
  ]) {
    if (!html.includes(requiredMarkup)) fail(`missing accessibility contract: ${requiredMarkup}`);
  }

  for (const misleadingTimelineMarkup of ['The horizontal gap is the story.', 'class="time-axis"', 'class="timeline-line"']) {
    if (html.includes(misleadingTimelineMarkup)) {
      fail(`comparison must not imply a calculated time position: ${misleadingTimelineMarkup}`);
    }
  }

  for (const unsupportedScoreReference of ['class="scenario-tick"', 'Scenario pace']) {
    if (html.includes(unsupportedScoreReference)) {
      fail(`score meter must not imply an undocumented reference threshold: ${unsupportedScoreReference}`);
    }
  }

  for (const id of ['tracks', 'history', 'updates']) {
    const openingTag = html.match(new RegExp(`<div id="${id}"[^>]*>`))?.[0];
    if (!openingTag) fail(`missing dynamic content container: ${id}`);
    else if (openingTag.includes('aria-live=')) fail(`${id} must not announce its complete rendered contents as a live region`);
  }
}

if (resilienceBuffer) {
  const css = resilienceBuffer.toString('utf8');
  if (!css.includes('@media (max-width: 780px)') || !css.includes('.nav nav {\n    display: flex;')) {
    fail('mobile primary navigation must remain visible');
  }

  const baseCss = stylesBuffer?.toString('utf8') ?? '';
  if (!baseCss.includes('@media(max-width:780px)') || !baseCss.includes('.hero-grid,.tracks{grid-template-columns:1fr}')) {
    fail('mobile hero and track cards must collapse to a single column');
  }

  const paper = baseCss.match(/--paper:(#[0-9a-f]{6})/i)?.[1];
  const muted = css.match(/--muted:\s*(#[0-9a-f]{6})/i)?.[1];
  const green = baseCss.match(/--green:(#[0-9a-f]{6})/i)?.[1];
  const down = css.match(/--down:\s*(#[0-9a-f]{6})/i)?.[1];
  if (!paper || !muted || !green || !down) {
    fail('paper and track-text color tokens must remain explicit six-digit hex values');
  } else {
    for (const [name, color] of [['muted', muted], ['up', green], ['down', down]]) {
      if (contrastRatio(paper, color) < 4.5) {
        fail(`${name} track text must meet WCAG AA 4.5:1 contrast against the paper background`);
      }
    }
  }

  if (!(cssPixelValue(css, '.sources a', 'font-size') >= 11)) {
    fail('source titles must remain at least 11px for evidence readability');
  }
  if (!(cssPixelValue(css, '.source-kind', 'font-size') >= 9)) {
    fail('source provenance labels must remain at least 9px for evidence readability');
  }
  if (!(cssPixelValue(css, '.track-delta', 'font-size') >= 10)) {
    fail('track changes must remain at least 10px for scanning readability');
  }
  if (!(cssPixelValue(css, '.tracks-note', 'font-size') >= 10)) {
    fail('track change legend must remain at least 10px for scanning readability');
  }
}

if (updatesBuffer) {
  try {
    const updates = JSON.parse(updatesBuffer.toString('utf8'));
    const contentFiles = (await readdir(join(root, 'content/updates')))
      .filter(file => /^\d{4}-\d{2}-\d{2}\.md$/.test(file));

    if (!Array.isArray(updates)) fail('data/updates.json must contain an array');
    else {
      if (updates.length !== contentFiles.length) fail('generated update count does not match dated content files');
      const dates = updates.map(update => update.date);
      const sortedDates = [...dates].sort((a, b) => b.localeCompare(a));
      if (dates.some((date, index) => date !== sortedDates[index])) fail('updates must be newest first');
      if (updates.some(update => !Array.isArray(update.sources) || !update.sources.length)) {
        fail('every generated update must retain at least one source');
      }
      if (updates.some(update => update.sources.some(source => !sourceKinds.includes(source.kind)))) {
        fail('every generated source must have a known provenance label');
      }
      const generatedSourceUrls = updates.flatMap(update => update.sources.map(source => source.url));
      if (generatedSourceUrls.includes('https://api-docs.deepseek.com/news/news251017')) {
        fail('generated sources must not retain the moved DeepSeek release URL');
      }
      if (!generatedSourceUrls.includes('https://api-docs.deepseek.com/news/news261017/')) {
        fail('generated sources must resolve the moved DeepSeek release URL');
      }

      if (indexBuffer) {
        const html = indexBuffer.toString('utf8');
        const latest = updates[0];
        for (const fallback of [
          `<span id="score">${latest.score}</span>`,
          `<span id="verdict" class="pill" data-verdict="${latest.verdict}">${latest.verdict}</span>`,
          '<span id="freshness-label" role="status" aria-live="polite">Assessment dated ',
          `aria-valuenow="${latest.score}" aria-valuetext="${latest.score} out of 100 — ${latest.verdict}"`,
          `id="update-${latest.date}" class="update latest"`,
          'tabindex="-1"',
          `aria-labelledby="update-title-${latest.date}"`,
          `<h3 id="update-title-${latest.date}">`,
          `<a class="source-jump" href="#sources-${latest.date}">${latest.sources.length} sources <span aria-hidden="true">↓</span></a>`,
          `<div id="sources-${latest.date}" class="sources" tabindex="-1" aria-label="Sources">`,
          'Latest published summary;',
          '<div id="tracks" class="tracks" aria-busy="false">',
          '<div id="history" aria-busy="false">',
          '<div id="updates" class="updates" aria-busy="false">'
        ]) {
          if (!html.includes(fallback)) fail(`generated HTML is missing static fallback: ${fallback}`);
        }
        if (html.includes('Loading the latest weekly assessment…')) {
          fail('generated HTML must not leave the latest assessment in a loading state');
        }
        if (html.includes('class="update-details"')) {
          fail('static fallback must keep the latest assessment expanded');
        }
        const expectedTrackDeltas = updates.length > 1 ? 4 : 0;
        const fallbackTrackDeltas = (html.match(/class="track-delta"/g) || []).length;
        if (fallbackTrackDeltas !== expectedTrackDeltas) {
          fail('static fallback must show each available latest track change');
        }
        const expectedTrackNotes = updates.length > 1 ? 1 : 0;
        const fallbackTrackNotes = (html.match(/class="tracks-note"/g) || []).length;
        if (fallbackTrackNotes !== expectedTrackNotes) {
          fail('static fallback must explain latest track changes when comparison is available');
        }
        const fallbackSourceKinds = (html.match(/class="source-kind"/g) || []).length;
        if (fallbackSourceKinds !== latest.sources.length) {
          fail('static fallback must label every latest-assessment source');
        }
        if ((html.match(/class="source-jump"/g) || []).length !== 1) {
          fail('static fallback must expose one direct link to the latest sources');
        }
      }

      if (indexBuffer) {
        const html = indexBuffer.toString('utf8');
        const structuredDataMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
        if (structuredDataMatch) {
          try {
            const structuredData = JSON.parse(structuredDataMatch[1]);
            if (structuredData.dateModified !== updates[0].date) {
              fail('JSON-LD modified date must match the latest assessment');
            }
          } catch {
            // Invalid JSON is reported with the index checks above.
          }
        }
      }

      if (feedBuffer) {
        const feed = feedBuffer.toString('utf8');
        const entries = [...feed.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(match => match[1]);
        if (!feed.startsWith('<?xml version="1.0" encoding="utf-8"?>')) fail('feed.xml must declare UTF-8 XML');
        if (!feed.includes('<feed xmlns="http://www.w3.org/2005/Atom">')) fail('feed.xml must be an Atom feed');
        if (entries.length !== updates.length) fail('feed entry count must match generated updates');
        if (!feed.includes(`<updated>${updates[0].date}T00:00:00Z</updated>`)) fail('feed updated date must match the latest assessment');
        for (const [index, update] of updates.entries()) {
          const entry = entries[index] ?? '';
          const url = `https://jemil-suleimanov.github.io/ai-2027-signal/#update-${update.date}`;
          if (!entry.includes(`<id>${url}</id>`) || !entry.includes(`<link href="${url}" />`)) {
            fail(`feed must retain the ${update.date} entry ID and link`);
          }
          const content = entry.match(/<content type="html">([^<]+)<\/content>/)?.[1] ?? '';
          const paragraphCount = update.body.split('\n\n').length + 2;
          if ((content.match(/&lt;p&gt;/g) || []).length !== paragraphCount ||
              !content.includes(`Evidence confidence: ${update.confidence}`) ||
              (content.match(/&lt;a href=&quot;https:\/\//g) || []).length !== update.sources.length ||
              (content.match(/rel=&quot;noreferrer&quot;/g) || []).length !== update.sources.length) {
            fail(`feed must include the ${update.date} assessment text and citations as escaped HTML`);
          }
        }
      }

      if (sitemapBuffer) {
        const sitemap = sitemapBuffer.toString('utf8');
        if (!sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>')) fail('sitemap.xml must declare UTF-8 XML');
        if (!sitemap.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')) fail('sitemap.xml must use the sitemap protocol namespace');
        if (!sitemap.includes('<loc>https://jemil-suleimanov.github.io/ai-2027-signal/</loc>')) fail('sitemap.xml must contain the canonical site URL');
        if (!sitemap.includes(`<lastmod>${updates[0].date}</lastmod>`)) fail('sitemap lastmod must match the latest assessment');
        if ((sitemap.match(/<url>/g) || []).length !== 1) fail('single-page sitemap must contain exactly one canonical URL');
        if (sitemap.includes('#update-')) fail('sitemap must not treat document fragments as separate pages');
      }

      if (robotsBuffer) {
        const robots = robotsBuffer.toString('utf8');
        if (robots !== 'User-agent: *\nAllow: /\nSitemap: https://jemil-suleimanov.github.io/ai-2027-signal/sitemap.xml\n') {
          fail('robots.txt must allow crawling and advertise the canonical sitemap');
        }
      }
    }
  } catch {
    fail('data/updates.json is not valid JSON');
  }
}

// The validator accepts LF and CRLF. Exercise the real builder in isolation to
// ensure platform line endings cannot change or prevent the published output.
const fixtureRoot = await mkdtemp(join(tmpdir(), 'ai-2027-format-'));
try {
  await mkdir(join(fixtureRoot, 'scripts'));
  await mkdir(join(fixtureRoot, 'content/updates'), { recursive: true });
  await cp(join(root, 'public'), join(fixtureRoot, 'public'), { recursive: true });
  await cp(join(root, 'scripts/build.mjs'), join(fixtureRoot, 'scripts/build.mjs'));
  await cp(join(root, 'scripts/check.mjs'), join(fixtureRoot, 'scripts/check.mjs'));
  await cp(join(root, 'scripts/source-provenance.mjs'), join(fixtureRoot, 'scripts/source-provenance.mjs'));
  await cp(join(root, 'scripts/assessment-date.mjs'), join(fixtureRoot, 'scripts/assessment-date.mjs'));
  await cp(join(root, 'scripts/xml-text.mjs'), join(fixtureRoot, 'scripts/xml-text.mjs'));
  const fixtureName = (await readdir(join(root, 'content/updates')))
    .filter(file => /^\d{4}-\d{2}-\d{2}\.md$/.test(file)).sort().at(-1);
  const lf = (await readFile(join(root, 'content/updates', fixtureName), 'utf8')).replaceAll('\r\n', '\n');
  const readFixtureOutput = () => Promise.all(['data/updates.json', 'feed.xml', 'sitemap.xml', 'robots.txt', 'index.html']
    .map(file => readFile(join(fixtureRoot, 'dist', file), 'utf8')));
  const outputs = [];
  for (const text of [lf, lf.replaceAll('\n', '\r\n')]) {
    await writeFile(join(fixtureRoot, 'content/updates', fixtureName), text);
    await promisify(execFile)(process.execPath, [join(fixtureRoot, 'scripts/check.mjs')]);
    await promisify(execFile)(process.execPath, [join(fixtureRoot, 'scripts/build.mjs')]);
    outputs.push(await readFixtureOutput());
  }
  if (outputs[0].some((output, index) => output !== outputs[1][index])) {
    fail('LF and CRLF content must produce identical generated output');
  }

  if (resolveSourceUrl('https://api-docs.deepseek.com/news/news251017') !==
      'https://api-docs.deepseek.com/news/news261017/') {
    fail('known moved source URL must resolve to its verified replacement');
  }
  if (resolveSourceUrl('https://api-docs.deepseek.com.example.org/news/news251017') !==
      'https://api-docs.deepseek.com.example.org/news/news251017') {
    fail('moved source URL aliases must not rewrite lookalike hosts');
  }

  for (const [url, expectedKind] of [
    ['https://ai-2027.com/', 'Scenario reference'],
    ['https://blog.aifutures.org/p/example', 'Scenario reference'],
    ['https://www.cisa.gov/news-events/cybersecurity-advisories/example', 'Government source'],
    ['https://digital-strategy.ec.europa.eu/en/library/example', 'Government source'],
    ['https://foreignaffairs.house.gov/news/press-releases/example', 'Government source'],
    ['https://www.aisi.gov.uk/blog/example', 'Government source'],
    ['https://www.bacs.admin.ch/en/example', 'Government source'],
    ['https://www.bis.gov/press-release/example', 'Government source'],
    ['https://www.gov.uk/government/news/example', 'Government source'],
    ['https://www.ised-isde.canada.ca/site/ised/en/example', 'Government source'],
    ['https://www.ncsc.gov.uk/blogs/example', 'Government source'],
    ['https://www.nist.gov/news-events/news/example', 'Government source'],
    ['https://metr.org/time-horizons/', 'Independent research'],
    ['https://evals.alignment.org/blog/example/', 'Independent research'],
    ['https://www.vals.ai/models/example', 'Independent research'],
    ['https://www.reuters.com/technology/', 'News reporting'],
    ['https://www.ft.com/content/example', 'News reporting'],
    ['https://www.theverge.com/ai-artificial-intelligence/example', 'News reporting'],
    ['https://www.politico.com/news/example', 'News reporting'],
    ['https://news.bloomberglaw.com/capital-markets/example', 'News reporting'],
    ['https://arxiv.org/abs/example', 'Research paper'],
    ['https://about.fb.com/news/example', 'First-party'],
    ['https://www.alibabacloud.com/blog/example', 'First-party'],
    ['https://data.alibabagroup.com/example.pdf', 'First-party'],
    ['https://docs.qwencloud.com/changelog/models', 'First-party'],
    ['https://www.anthropic.com/news/example', 'First-party'],
    ['https://assets.claude.com/example.pdf', 'First-party'],
    ['https://blog.google/innovation-and-ai/example', 'First-party'],
    ['https://deepmind.google/blog/example', 'First-party'],
    ['https://deploymentsafety.openai.com/example', 'First-party'],
    ['https://help.openai.com/en/articles/example', 'First-party'],
    ['https://www.microsoft.com/en-us/research/example', 'First-party'],
    ['https://mistral.ai/news/example', 'First-party'],
    ['https://mini-frontier-lab.ai/', 'Independent research'],
    ['https://investors.danaher.com/example', 'First-party'],
    ['https://investor.nvidia.com/news/example', 'First-party'],
    ['https://longcat.ai/blog/example', 'First-party'],
    ['https://nebius.com/newsroom/example', 'First-party'],
    ['https://www.noeri.ai/blog/example', 'First-party'],
    ['https://research.meta.ai/static/example-model-card', 'First-party'],
    ['https://research.nvidia.com/labs/example', 'First-party'],
    ['https://z.ai/blog/example', 'First-party'],
    ['https://storage.googleapis.com/deepmind-media/papers/hfe_tech_paper.pdf', 'First-party'],
    ['https://storage.googleapis.com/deepmind-media/papers/another.pdf', 'Other source'],
    ['https://example.org/new-publisher', 'Other source'],
    ['https://about.fb.com.example.org/news/example', 'Other source'],
    ['https://alibabacloud.com.example.org/blog/example', 'Other source'],
    ['https://data.alibabagroup.com.example.org/example.pdf', 'Other source'],
    ['https://docs.qwencloud.com.example.org/changelog/models', 'Other source'],
    ['https://bis.gov.example.org/press-release/example', 'Other source'],
    ['https://cisa.gov.example.org/advisory', 'Other source'],
    ['https://digital-strategy.ec.europa.eu.example.org/library/example', 'Other source'],
    ['https://foreignaffairs.house.gov.example.org/news/example', 'Other source'],
    ['https://evals.alignment.org.example.org/blog/example', 'Other source'],
    ['https://news.bloomberglaw.com.example.org/report', 'Other source'],
    ['https://aisi.gov.uk.example.org/blog/example', 'Other source'],
    ['https://bacs.admin.ch.example.org/en/example', 'Other source'],
    ['https://gov.uk.example.org/government/news/example', 'Other source'],
    ['https://ised-isde.canada.ca.example.org/site/ised/en/example', 'Other source'],
    ['https://ncsc.gov.uk.example.org/blogs/example', 'Other source'],
    ['https://nist.gov.example.org/report', 'Other source'],
    ['https://blog.google.example.org/release', 'Other source'],
    ['https://deepmind.google.example.org/release', 'Other source'],
    ['https://blog.aifutures.org.example.org/update', 'Other source'],
    ['https://deploymentsafety.openai.com.example.org/card', 'Other source'],
    ['https://assets.claude.com.example.org/report.pdf', 'Other source'],
    ['https://help.openai.com.example.org/article', 'Other source'],
    ['https://mini-frontier-lab.ai.example.org/', 'Other source'],
    ['https://ft.com.example.org/report', 'Other source'],
    ['https://theverge.com.example.org/report', 'Other source'],
    ['https://politico.com.example.org/report', 'Other source'],
    ['https://vals.ai.example.org/models/example', 'Other source'],
    ['https://investors.danaher.com.example.org/release', 'Other source'],
    ['https://investor.nvidia.com.example.org/news/example', 'Other source'],
    ['https://longcat.ai.example.org/blog/example', 'Other source'],
    ['https://nebius.com.example.org/newsroom/example', 'Other source'],
    ['https://noeri.ai.example.org/blog/example', 'Other source'],
    ['https://research.meta.ai.example.org/card', 'Other source'],
    ['https://research.nvidia.com.example.org/labs/example', 'Other source'],
    ['https://microsoft.com.example.org/research/example', 'Other source'],
    ['https://mistral.ai.example.org/news/example', 'Other source'],
    ['https://z.ai.example.org/blog/example', 'Other source'],
    ['https://storage.googleapis.com.example.org/deepmind-media/papers/hfe_tech_paper.pdf', 'Other source'],
    ['https://reuters.com.example.org/report', 'Other source'],
    ['https://example.org/reuters.com', 'Other source']
  ]) {
    if (describeSource(url) !== expectedKind) {
      fail(`source provenance mismatch for ${url}`);
    }
  }

  const currencyText = 'Cost notation: $$; budget: $20.';
  const currencyUpdate = lf.trimEnd().replace(/^title:.*$/m, () => `title: ${currencyText}`) + `\n\n${currencyText}\n`;
  await writeFile(join(fixtureRoot, 'content/updates', fixtureName), currencyUpdate);
  await promisify(execFile)(process.execPath, [join(fixtureRoot, 'scripts/build.mjs')]);
  const currencyHtml = await readFile(join(fixtureRoot, 'dist/index.html'), 'utf8');
  if (!currencyHtml.includes(`<h2 id="week-title">${currencyText}</h2>`) ||
      !currencyHtml.includes(`<p>${currencyText}</p>`)) {
    fail('static fallback must preserve literal dollar signs in assessment titles and prose');
  }

  const hostileMarkup = '<img src=x onerror=alert(1)>';
  const hostileUpdate = lf.replace(/^title:\s*(.+)$/m, `title: ${hostileMarkup}`) + `\n\n${hostileMarkup}\n`;
  await writeFile(join(fixtureRoot, 'content/updates', fixtureName), hostileUpdate);
  await promisify(execFile)(process.execPath, [join(fixtureRoot, 'scripts/build.mjs')]);
  const hostileHtml = await readFile(join(fixtureRoot, 'dist/index.html'), 'utf8');
  if (hostileHtml.includes(hostileMarkup)) {
    fail('static fallback must not render editorial text as HTML');
  }
  if (!hostileHtml.includes('&lt;img src=x onerror=alert(1)&gt;')) {
    fail('static fallback must retain escaped editorial text');
  }
  const hostileFeedContent = (await readFile(join(fixtureRoot, 'dist/feed.xml'), 'utf8'))
    .match(/<content type="html">([^<]+)<\/content>/)?.[1] ?? '';
  if (!hostileFeedContent.includes('&amp;lt;img src=x onerror=alert(1)&amp;gt;') ||
      hostileFeedContent.includes('&lt;img src=x onerror=alert(1)&gt;')) {
    fail('feed content must escape editorial text for both HTML and XML');
  }

  const sourceLine = lf.match(/^sources:\s*(.+)$/m)?.[1] || '';
  const firstSource = sourceLine.split(';')[0];
  const firstSourceUrl = firstSource.slice(firstSource.lastIndexOf('|') + 1);
  const firstHost = new URL(firstSourceUrl).hostname;
  const equivalentUrl = firstSourceUrl.replace(firstHost, firstHost.toUpperCase());
  const duplicateSource = lf.replace(/^sources:\s*(.+)$/m, `$&;Equivalent duplicate|${equivalentUrl}`);
  await writeFile(join(fixtureRoot, 'content/updates', fixtureName), duplicateSource);
  try {
    await promisify(execFile)(process.execPath, [join(fixtureRoot, 'scripts/check.mjs')]);
    fail('content validation must reject canonically equivalent source URLs');
  } catch (error) {
    if (!String(error.stderr).includes('duplicate source URL')) {
      fail(`equivalent source regression failed unexpectedly: ${error.message}`);
    }
  }

  const marker = 'synthetic-redaction-marker';
  const movedSourceCollision = lf.replace(/^sources:.*$/m,
    'sources: Legacy citation| https://api-docs.deepseek.com/news/news251017 ;Current citation|https://api-docs.deepseek.com/news/news261017/');
  await writeFile(join(fixtureRoot, 'content/updates', fixtureName), movedSourceCollision);
  try {
    await promisify(execFile)(process.execPath, [join(fixtureRoot, 'scripts/check.mjs')]);
    fail('content validation must reject citations that resolve to the same URL');
  } catch (error) {
    if (error.code !== 1 || !String(error.stderr).includes(`${fixtureName}: source #2: duplicate source URL`)) {
      fail('content validation must identify the duplicate resolved citation by position');
    }
  }

  const credentialSource = lf.replace(firstSourceUrl, `https://fixture-user:${marker}@example.com/evidence`);
  await writeFile(join(fixtureRoot, 'content/updates', fixtureName), credentialSource);
  try {
    await promisify(execFile)(process.execPath, [join(fixtureRoot, 'scripts/check.mjs')]);
    fail('content validation must reject source URLs containing credentials');
  } catch (error) {
    if (error.code !== 1 || !String(error.stderr).includes(`${fixtureName}: source #1: source URL must not contain credentials`)) {
      fail('credential source regression must report the assessment and citation position');
    }
    if (`${error.stdout}${error.stderr}`.includes(marker) || String(error.stderr).includes('fixture-user')) {
      fail('credential source diagnostics must not echo credentials');
    }
  }

  for (const [invalidUpdate, expectedMessage] of [
    [lf.replace(firstSource, marker), 'source #1: invalid source entry'],
    [lf.replace(firstSourceUrl, `not a URL ${marker}`), 'source #1: invalid source URL'],
    [lf.replace(firstSourceUrl, `http://example.com/${marker}`), 'source #1: source URL must use HTTPS'],
    [lf.replace(/^verdict:.*$/m, `verdict: ${marker}`), 'invalid verdict'],
    [lf.replace(/^verdict:.*$/m, marker), 'malformed frontmatter at line ']
  ]) {
    await writeFile(join(fixtureRoot, 'content/updates', fixtureName), invalidUpdate);
    try {
      await promisify(execFile)(process.execPath, [join(fixtureRoot, 'scripts/check.mjs')]);
      fail(`content validation must fail for: ${expectedMessage}`);
    } catch (error) {
      if (error.code !== 1 || !String(error.stderr).includes(`${fixtureName}: ${expectedMessage}`)) {
        fail(`content validation must report: ${expectedMessage}`);
      }
      if (`${error.stdout}${error.stderr}`.includes(marker)) fail('validation diagnostics must not echo invalid content');
    }
  }

  await writeFile(join(fixtureRoot, 'content/updates', fixtureName), credentialSource);
  try {
    await promisify(execFile)(process.execPath, [join(fixtureRoot, 'scripts/build.mjs')]);
    fail('builder must reject source URLs containing credentials');
  } catch (error) {
    if (!String(error.stderr).includes(`${fixtureName}: source #1: source URL must not contain credentials`)) {
      fail('builder must identify the rejected citation without printing its URL');
    }
  }

  const insecureSource = lf.replace(firstSourceUrl, 'http://example.com/evidence');
  await writeFile(join(fixtureRoot, 'content/updates', fixtureName), insecureSource);
  try {
    await promisify(execFile)(process.execPath, [join(fixtureRoot, 'scripts/check.mjs')]);
    fail('content validation must reject source URLs without HTTPS');
  } catch (error) {
    if (!String(error.stderr).includes('source URL must use HTTPS')) {
      fail(`insecure source regression failed unexpectedly: ${error.message}`);
    }
  }

  await writeFile(join(fixtureRoot, 'content/updates', fixtureName), insecureSource);
  try {
    await promisify(execFile)(process.execPath, [join(fixtureRoot, 'scripts/build.mjs')]);
    fail('builder must reject source URLs without HTTPS');
  } catch (error) {
    if (!String(error.stderr).includes(`${fixtureName}: source #1: source URL must use HTTPS`)) {
      fail('builder must identify the citation that does not use HTTPS');
    }
  }

  // An invalid archive must fail before touching a previous good build.
  await writeFile(join(fixtureRoot, 'content/updates', fixtureName), lf);
  await promisify(execFile)(process.execPath, [join(fixtureRoot, 'scripts/build.mjs')]);
  const archiveName = '2000-01-01.md';
  const archivePath = join(fixtureRoot, 'content/updates', archiveName);
  if (invalidXmlLine('Tabs\t, newlines\r\n, accents café, and supplementary text 🧪.') !== null ||
      invalidXmlLine('first\r\nsecond\u000B') !== 2 ||
      invalidXmlLine('first\nsecond\uFFFE') !== 2) {
    fail('XML character validation must retain valid Unicode and identify the first invalid line');
  }
  const invalidXmlText = `\n\nSynthetic XML test: \u000B\uFFFE.\n`;
  await writeFile(archivePath, lf.replace(/^date:.*$/m, 'date: 2000-01-01') + invalidXmlText);
  for (const script of ['check.mjs', 'build.mjs']) {
    try {
      await promisify(execFile)(process.execPath, [join(fixtureRoot, 'scripts', script)]);
      fail(`${script} must reject text that cannot be represented in XML 1.0`);
    } catch (error) {
      if (error.code !== 1 || !String(error.stderr).includes(`${archiveName}: unsupported XML character at line `) ||
          String(error.stderr).includes('Synthetic XML test')) {
        fail(`${script} must report the affected file and line without logging the rejected text`);
      }
    }
  }
  await rm(archivePath);
  const afterInvalidXml = await readFixtureOutput();
  if (afterInvalidXml.some((value, index) => value !== outputs[0][index])) {
    fail('XML-incompatible text must leave the previous build untouched');
  }

  for (const [invalidUpdate, reason] of [
    [credentialSource, 'source #1: source URL must not contain credentials'],
    [insecureSource, 'source #1: source URL must use HTTPS'],
    [lf.replace(firstSourceUrl, `not a URL ${marker}`), 'source #1: source URL must be a valid HTTPS URL'],
    [duplicateSource, `source #${sourceLine.split(';').filter(Boolean).length + 1}: duplicate source URL`],
    [movedSourceCollision, 'source #2: duplicate source URL']
  ]) {
    await writeFile(archivePath, invalidUpdate.replace(/^date:.*$/m, 'date: 2000-01-01'));
    try {
      await promisify(execFile)(process.execPath, [join(fixtureRoot, 'scripts/build.mjs')]);
      fail('builder must reject invalid citations in archived assessments');
    } catch (error) {
      if (error.code !== 1 || !String(error.stderr).includes(`${archiveName}: ${reason}`)) {
        fail('builder must report the archive filename, citation position and reason');
      }
      if (`${error.stdout}${error.stderr}`.includes(marker)) fail('builder must not print rejected citation contents');
    }
    if (await readFile(join(fixtureRoot, 'dist/data/updates.json'), 'utf8') !== outputs[0][0]) {
      fail('rejected archive citations must leave the previous build untouched');
    }
  }
  await rm(archivePath);

  for (const [invalidName, date, reason] of [
    ['2000-02-30.md', '2000-02-30', 'invalid date (expected YYYY-MM-DD)'],
    ['9999-12-31.md', '9999-12-31', 'date must not be in the future'],
    [archiveName, fixtureName.slice(0, -3), 'filename must match date'],
    [archiveName, 'synthetic-date-marker', 'invalid date (expected YYYY-MM-DD)']
  ]) {
    const invalidPath = join(fixtureRoot, 'content/updates', invalidName);
    await writeFile(invalidPath, lf.replace(/^date:.*$/m, `date: ${date}`));
    try {
      await promisify(execFile)(process.execPath, [join(fixtureRoot, 'scripts/build.mjs')]);
      fail('builder must reject an invalid assessment date');
    } catch (error) {
      if (error.code !== 1 || !String(error.stderr).includes(`${invalidName}: ${reason}`)) {
        fail('builder must report the affected file and the date validation reason');
      }
      if (`${error.stdout}${error.stderr}`.includes('synthetic-date-marker')) {
        fail('builder must not print rejected date values');
      }
    } finally {
      await rm(invalidPath);
    }
    const output = await readFixtureOutput();
    if (output.some((value, index) => value !== outputs[0][index])) {
      fail('rejected assessment dates must leave the previous build untouched');
    }
  }

  const futureDate = '9999-12-31';
  const futureName = `${futureDate}.md`;
  const futureUpdate = lf.replace(/^date:\s*\d{4}-\d{2}-\d{2}$/m, `date: ${futureDate}`);
  await rm(join(fixtureRoot, 'content/updates', fixtureName), { force: true });
  await writeFile(join(fixtureRoot, 'content/updates', futureName), futureUpdate);
  try {
    await promisify(execFile)(process.execPath, [join(fixtureRoot, 'scripts/check.mjs')]);
    fail('content validation must reject future-dated updates');
  } catch (error) {
    if (!String(error.stderr).includes('date must not be in the future')) {
      fail(`future date regression failed unexpectedly: ${error.message}`);
    }
  }
} catch (error) {
  fail(`line-ending build regression: ${error.message}`);
} finally {
  await rm(fixtureRoot, { recursive: true, force: true });
}

if (failures) process.exit(1);
console.log(`Build checks passed for ${versionedAssets.length} versioned assets, structured metadata, Atom feed, sitemap, and robots.txt`);
