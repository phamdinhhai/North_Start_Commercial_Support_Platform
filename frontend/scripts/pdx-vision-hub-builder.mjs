/**
 * Portable Self-Contained PDX Vision Hub Builder & Link Integrity Verifier (G1).
 * Generates `visual-index.html`, `visual-index-interactions.html`, `evidence-manifest.json`,
 * and verifies every `href`/`src` inside the HTML hub uses relative paths resolving inside `outRoot`.
 */
import fs from 'node:fs';
import path from 'node:path';

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fileExistsInRoot(rootDir, relPath) {
  if (!relPath || typeof relPath !== 'string') return false;
  const clean = relPath.split('#')[0].split('?')[0];
  if (!clean) return false;
  const resolved = path.resolve(rootDir, clean);
  return resolved.startsWith(path.resolve(rootDir)) && fs.existsSync(resolved);
}

function badgeMeta(journey) {
  if (journey.passed) return { cls: 'pass', label: 'PASS' };
  if (journey.status === 'PARTIAL') return { cls: 'partial', label: 'PARTIAL' };
  return { cls: 'fail', label: 'FAIL' };
}

function renderJourneyCard(j) {
  const badge = badgeMeta(j);
  const residualHtml = j.residual ? `<p class="residual"><strong>Residual:</strong> ${esc(j.residual)}</p>` : '';
  const shotsHtml = (j.screenshots ?? [])
    .map((s) => `<figure><figcaption>${esc(path.basename(s))}</figcaption><a href="${esc(s)}" target="_blank"><img src="${esc(s)}" alt="${esc(j.id)}" loading="lazy" /></a></figure>`)
    .join('');
  return `
    <section class="card" id="journey-${esc(j.id)}">
      <div class="head">
        <div><h2>${esc(j.id)} — ${esc(j.title)}</h2>${residualHtml}</div>
        <span class="badge ${badge.cls}">${badge.label}</span>
      </div>
      <div class="grid">${shotsHtml}</div>
    </section>`;
}

const SHARED_CSS = `
  body { font-family: Inter, system-ui, -apple-system, sans-serif; background:#F5F7FB; color:#17233B; margin:0; padding:24px; }
  .wrap { max-width:1480px; margin:0 auto; }
  header, .card { background:#fff; border:1px solid #E2E8F0; border-radius:12px; padding:18px 22px; margin-bottom:18px; }
  h1 { margin:0 0 6px; font-size:22px; } h2 { margin:0; font-size:16px; }
  .meta { color:#52627A; font-size:12px; margin:6px 0 0; line-height:1.5; }
  .residual { color:#92400E; background:#FFFBEB; border:1px solid #FDE68A; border-radius:8px; padding:6px 10px; font-size:12px; margin:8px 0 0; }
  .head { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; margin-bottom:12px; }
  .badge { font-size:11px; font-weight:700; padding:4px 10px; border-radius:999px; white-space:nowrap; }
  .pass { background:#ECFDF5; color:#15803D; } .partial { background:#FFFBEB; color:#B45309; } .fail { background:#FEF2F2; color:#B91C1C; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(320px,1fr)); gap:12px; }
  figure { margin:0; border:1px solid #E2E8F0; border-radius:10px; overflow:hidden; background:#F8FAFC; }
  figcaption { padding:6px 10px; font-size:11px; font-weight:600; background:#fff; border-bottom:1px solid #E2E8F0; }
  img { width:100%; height:auto; display:block; }
  video { width:100%; max-width:960px; border-radius:10px; border:1px solid #E2E8F0; }
  .links { margin-top:12px; display:flex; gap:10px; flex-wrap:wrap; font-size:12px; }
  .links a { color:#2457D6; font-weight:600; text-decoration:none; padding:6px 10px; background:#EEF4FF; border-radius:8px; }
  table { width:100%; border-collapse:collapse; font-size:12px; margin-top:10px; }
  th, td { text-align:left; padding:8px 10px; border-bottom:1px solid #E2E8F0; }
  th { color:#52627A; font-weight:600; background:#F8FAFC; }
  td a { color:#2457D6; font-weight:600; text-decoration:none; }
`;

function buildOptionalStaticSection(rootDir) {
  const afterPath = path.join(rootDir, 'manifest-after.json');
  if (!fs.existsSync(afterPath)) return { links: '', html: '' };
  let after;
  let before = { entries: [] };
  try {
    after = JSON.parse(fs.readFileSync(afterPath, 'utf8'));
    const beforePath = path.join(rootDir, 'manifest-before.json');
    if (fs.existsSync(beforePath)) before = JSON.parse(fs.readFileSync(beforePath, 'utf8'));
  } catch {
    return { links: '', html: '' };
  }
  const beforeMap = new Map((before.entries ?? []).map((e) => [`${e.id}__${e.viewport}`, e]));
  const validEntries = (after.entries ?? []).filter((e) => fileExistsInRoot(rootDir, e.file));
  if (validEntries.length === 0) return { links: '', html: '' };

  const cards = validEntries.map((a) => {
    const b = beforeMap.get(`${a.id}__${a.viewport}`);
    const hasBefore = b && fileExistsInRoot(rootDir, b.file);
    return `
      <div class="grid" style="margin-top:10px">
        ${hasBefore ? `<figure><figcaption>BEFORE — ${esc(a.label)} (${esc(a.viewport)})</figcaption><a href="${esc(b.file)}" target="_blank"><img src="${esc(b.file)}" alt="Before ${esc(a.label)}" loading="lazy" /></a></figure>` : ''}
        <figure><figcaption>AFTER — ${esc(a.label)} (${esc(a.viewport)})</figcaption><a href="${esc(a.file)}" target="_blank"><img src="${esc(a.file)}" alt="After ${esc(a.label)}" loading="lazy" /></a></figure>
      </div>`;
  }).join('\n');

  const extraLinks = [
    fileExistsInRoot(rootDir, 'manifest-before.json') ? '<a href="manifest-before.json">manifest-before.json</a>' : '',
    '<a href="manifest-after.json">manifest-after.json</a>',
  ].filter(Boolean).join('\n        ');

  return {
    links: extraLinks,
    html: `<section class="card"><h2>Static Route Captures (${validEntries.length} views)</h2>${cards}</section>`,
  };
}

export function verifyHtmlLinks(rootDir, htmlFiles) {
  const checkedLinks = [];
  const brokenLinks = [];
  const absoluteLinks = [];
  const attrPattern = /\b(?:href|src)="([^"]+)"/g;

  for (const relHtml of htmlFiles) {
    const fullHtml = path.join(rootDir, relHtml);
    if (!fs.existsSync(fullHtml)) {
      brokenLinks.push({ file: relHtml, target: relHtml, reason: 'missing_html_file' });
      continue;
    }
    const content = fs.readFileSync(fullHtml, 'utf8');
    let match;
    while ((match = attrPattern.exec(content)) !== null) {
      const target = match[1].trim();
      if (!target || target.startsWith('#') || /^https?:\/\//i.test(target)) continue;
      checkedLinks.push({ file: relHtml, target });
      if (/^file:/i.test(target) || /^[A-Za-z]:[\\/]/.test(target) || target.startsWith('/')) {
        absoluteLinks.push({ file: relHtml, target });
        continue;
      }
      if (!fileExistsInRoot(rootDir, target)) {
        brokenLinks.push({ file: relHtml, target, reason: 'target_not_found' });
      }
    }
  }

  return {
    passed: brokenLinks.length === 0 && absoluteLinks.length === 0,
    checkedCount: checkedLinks.length,
    brokenLinks,
    absoluteLinks,
  };
}

export function writePortableVisionHub(rootDir, manifest) {
  const hasVideo = fileExistsInRoot(rootDir, manifest.video);
  const hasTrace = fileExistsInRoot(rootDir, manifest.trace);
  const staticOpt = buildOptionalStaticSection(rootDir);

  const partialCount = manifest.journeys.filter((j) => !j.passed && j.status === 'PARTIAL').length;
  const failedCount = manifest.journeys.filter((j) => !j.passed && j.status !== 'PARTIAL').length;
  const cardsHtml = manifest.journeys.map(renderJourneyCard).join('\n');

  const interactionsHtml = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>North Start — PDX Wave 3 Interaction-Level Vision Acceptance</title>
  <style>${SHARED_CSS}</style>
</head>
<body>
  <div class="wrap">
    <header>
      <h1>North Start — PDX Interaction-Level Vision Acceptance</h1>
      <p class="meta">Branch: <code>${esc(manifest.environment.candidateBranch)}</code> · Candidate SHA: <code>${esc(manifest.environment.candidateSha)}</code> · Node ${esc(manifest.environment.nodeVersion)} · Browser ${esc(manifest.environment.browserVersion)} · Mode: <code>${esc(manifest.environment.fixtureMode)}</code></p>
      <p class="meta">Passed: <strong>${manifest.summary.passedJourneys}/${manifest.summary.totalJourneys}</strong> · Partial: <strong>${partialCount}</strong> · Failed: <strong>${failedCount}</strong> · Console Errors: <strong>${manifest.summary.consoleErrors.length}</strong> · Captured UTC: ${esc(manifest.environment.capturedAtUtc)}</p>
      <div class="links">
        <a href="visual-index.html">← Master Vision Hub</a>
        <a href="evidence-manifest.json">evidence-manifest.json</a>
        <a href="manifest-interactions.json">manifest-interactions.json</a>
        ${hasVideo ? `<a href="${esc(manifest.video)}">▶ Interaction Walkthrough Video (WebM)</a>` : ''}
        ${hasTrace ? `<a href="${esc(manifest.trace)}">📦 Interaction Playwright Trace (.zip)</a>` : ''}
      </div>
    </header>
    ${hasVideo ? `<section class="card"><h2>Interactive Multi-Journey Recording (1366×768)</h2><div style="margin-top:10px"><video controls src="${esc(manifest.video)}"></video></div></section>` : ''}
    ${cardsHtml}
  </div>
</body>
</html>`;

  const matrixRows = manifest.journeys.map((j) => {
    const b = badgeMeta(j);
    return `<tr>
      <td><a href="#journey-${esc(j.id)}">${esc(j.id)}</a></td>
      <td>${esc(j.title)}</td>
      <td><span class="badge ${b.cls}">${b.label}</span></td>
      <td>${(j.screenshots ?? []).length}</td>
      <td><a href="visual-index-interactions.html#journey-${esc(j.id)}">Open detail →</a></td>
    </tr>`;
  }).join('\n');

  const masterHtml = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>North Start — Portable PDX Vision Evidence Hub</title>
  <style>${SHARED_CSS}</style>
</head>
<body>
  <div class="wrap">
    <header>
      <h1>North Start — Portable PDX Vision Evidence Hub</h1>
      <p class="meta">Self-contained relative-link evidence bundle (zero <code>file:///</code> paths). Branch: <code>${esc(manifest.environment.candidateBranch)}</code> · Candidate SHA: <code>${esc(manifest.environment.candidateSha)}</code> · Tree SHA: <code>${esc(manifest.environment.candidateTreeSha)}</code> · Dirty: <code>${manifest.environment.workingTreeDirty}</code></p>
      <p class="meta">Passed: <strong>${manifest.summary.passedJourneys}/${manifest.summary.totalJourneys}</strong> · Partial: <strong>${partialCount}</strong> · Failed: <strong>${failedCount}</strong> · Console Errors: <strong>${manifest.summary.consoleErrors.length}</strong> · Node ${esc(manifest.environment.nodeVersion)} · Browser ${esc(manifest.environment.browserVersion)}</p>
      <div class="links">
        <a href="visual-index-interactions.html">Interactive Acceptance Report</a>
        <a href="evidence-manifest.json">evidence-manifest.json</a>
        <a href="manifest-interactions.json">manifest-interactions.json</a>
        ${hasVideo ? `<a href="${esc(manifest.video)}">▶ Walkthrough Video (WebM)</a>` : ''}
        ${hasTrace ? `<a href="${esc(manifest.trace)}">📦 Playwright Trace (.zip)</a>` : ''}
        ${staticOpt.links}
      </div>
    </header>
    <section class="card">
      <h2>Journey Verification Matrix</h2>
      <table>
        <thead><tr><th>ID</th><th>Journey</th><th>Status</th><th>Screenshots</th><th>Detail</th></tr></thead>
        <tbody>${matrixRows}</tbody>
      </table>
    </section>
    ${hasVideo ? `<section class="card"><h2>End-to-End Interactive Recording (1366×768)</h2><div style="margin-top:10px"><video controls src="${esc(manifest.video)}"></video></div></section>` : ''}
    ${cardsHtml}
    ${staticOpt.html}
  </div>
</body>
</html>`;

  // Write manifests first so link verifier sees every target file on disk
  const baseEvidenceManifest = {
    schemaVersion: 'pdx-vision-hub/v1',
    hubFiles: {
      masterIndex: 'visual-index.html',
      interactionsIndex: 'visual-index-interactions.html',
      masterManifest: 'evidence-manifest.json',
      interactionsManifest: 'manifest-interactions.json',
    },
    ...manifest,
  };
  fs.writeFileSync(path.join(rootDir, 'manifest-interactions.json'), JSON.stringify(manifest, null, 2), 'utf8');
  fs.writeFileSync(path.join(rootDir, 'evidence-manifest.json'), JSON.stringify(baseEvidenceManifest, null, 2), 'utf8');
  fs.writeFileSync(path.join(rootDir, 'visual-index-interactions.html'), interactionsHtml, 'utf8');
  fs.writeFileSync(path.join(rootDir, 'visual-index.html'), masterHtml, 'utf8');

  const linkIntegrity = verifyHtmlLinks(rootDir, ['visual-index.html', 'visual-index-interactions.html']);
  const finalManifest = { ...manifest, linkIntegrity };
  const finalEvidenceManifest = { ...baseEvidenceManifest, linkIntegrity };
  fs.writeFileSync(path.join(rootDir, 'manifest-interactions.json'), JSON.stringify(finalManifest, null, 2), 'utf8');
  fs.writeFileSync(path.join(rootDir, 'evidence-manifest.json'), JSON.stringify(finalEvidenceManifest, null, 2), 'utf8');

  return { linkIntegrity, evidenceManifest: finalEvidenceManifest };
}
