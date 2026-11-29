// Optional browser regression check. Requires Playwright, resolved through NODE_PATH
// or a local installation. All API calls are fixtures; no live generation is used.
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)('playwright');
const { default: AxeBuilder } = await import('@axe-core/playwright');
const { buildPipelineOverview } = await import('../lib/pipeline-overview.js');
const baselineRevision = process.env.ADMIN_UX_BASE_REVISION || 'HEAD';
const server = createServer(async (req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname;
  if (!['/admin.html', '/admin-run.js', '/admin-usage.js', '/pipeline-board.js', '/pipeline-insights.js', '/linkedin-job-link.js', '/assets/admin-ui.js', '/assets/admin-ui.css', '/assets/task-ui.js', '/task-ui.css'].includes(name)) { res.writeHead(404).end(); return; }
  res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html');
  const source = process.env.ADMIN_UX_BASELINE && name === '/admin.html'
    ? execFileSync('git', ['show', baselineRevision + ':public/admin.html'], { encoding: 'utf8' })
    : await readFile(new URL('../public' + name, import.meta.url));
  res.end(source);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
let passed = 0;
const check = (name, value) => { assert.ok(value, name); console.log('ok ' + name); passed++; };
// Synthetic email status proposal / interview timeline fixture. Every API call is stubbed
// and recorded in `calls`; nothing reaches a real backend.
async function proposalsFixture(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await context.addInitScript(() => { sessionStorage.setItem('bfit_admin_secret', 'synthetic-fixture'); });
  const base = (id, extra) => ({ id, company: 'Company ' + id, role: 'Engineering Manager', stage: 'reviewing', location: 'London', salary: '',
    jobDescription: 'A synthetic description long enough for the workspace to show it.', hasDescription: true, notes: '', instructions: '',
    createdAt: '2026-10-20T10:00:00Z', sourceUrl: 'https://example.com/jobs/' + id, score: 78, scoreBreakdown: {}, fitReportId: 'fit-' + id, questions: [],
    hasCoverLetter: false, hasBrief: false, applicationCv: { status: 'missing' }, interviewTimeline: [], ...extra });
  const jobs = [
    base('nw1', { company: 'Northwind Labs', role: 'Director of Engineering', score: 86,
      // Saved by the retired posting check and review agent: none of it may show.
      agentReview: { lean: 'ask', reason: 'Unclear.', question: 'Is a hybrid role workable?', advanceProbability: 0.4, dropProbability: 0.3 },
      postingCheck: { status: 'checked', checkedAt: '2026-10-28T09:00:00Z', gaps: [{ id: 'g1', kind: 'salary', label: 'Salary range', state: 'open' }],
        form: { source: 'greenhouse', status: 'ready', questions: [{ id: 'q1', text: 'Why Northwind?', state: 'drafted' }] } },
      questions: [{ id: 'mq1', q: 'Why do you want to lead engineering at Northwind?', limit: 150, a: '' }] }),
    base('ap1', { company: 'Contoso Cloud', role: 'Engineering Director', stage: 'applied', score: 83, interviewTimeline: [
      { id: 't1', date: '2026-10-22', round: 'Recruiter screen', kind: 'phone', source: 'email', notes: 'Friendly. Asked about team size.', proposalId: 'pr0', createdAt: '2026-10-21T10:00:00Z', updatedAt: '2026-10-21T10:00:00Z' },
      { id: 't2', date: '2026-10-29T14:00:00Z', round: 'Hiring manager', kind: 'video', source: 'manual', notes: '', proposalId: '', createdAt: '2026-10-25T10:00:00Z', updatedAt: '2026-10-25T10:00:00Z' }] }),
    base('ap2', { company: 'Adventure Works', role: 'Head of Engineering', stage: 'new', score: 74, fitReportId: '' }),
  ];
  const applied = new Set();
  const proposals = () => [
    { id: 'pr1', jobId: 'ap1', company: 'Contoso Cloud', role: 'Engineering Director', stage: 'applied', proposedStage: 'interviewing',
      summary: 'Contoso invited you to a final round with the VP of Product.', interview: { date: '2026-11-03T15:00:00Z', round: 'Final round', kind: 'video', notes: '' }, confidence: 0.92, matchedBy: 'thread',
      email: { subject: 'Final round invitation', from: 'recruiter@contoso.example', date: '2026-10-28T08:30:00Z', link: 'https://mail.google.com/mail/u/0/#all/thread1' }, createdAt: '2026-10-28T08:45:00Z' },
    { id: 'pr2', jobId: 'ap2', company: 'Adventure Works', role: 'Head of Engineering', stage: 'new', proposedStage: 'reviewing',
      summary: 'Adventure Works asked for your CV and a short call.', interview: null, confidence: 0.7, matchedBy: 'sender',
      email: { subject: 'Next steps', from: 'talent@adventure.example', date: '2026-10-27T12:00:00Z', link: 'https://mail.google.com/mail/u/0/#all/thread2' }, createdAt: '2026-10-27T12:30:00Z' },
  ].filter(item => !applied.has(item.id));
  const calls = [];
  const clone = value => JSON.parse(JSON.stringify(value));
  await context.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url()), body = request.postDataJSON();
    const reply = (json, status = 200) => route.fulfill({ status, json });
    if (url.pathname !== '/api/admin/jobs') return reply({ error: 'Unexpected fixture request' }, 404);
    if (request.method() === 'GET') {
      if (url.searchParams.get('emailProposals') === '1') return reply({ items: proposals() });
      if (url.searchParams.get('overview') === '1') {
        const range = ['7', '14', '30', '90'].includes(url.searchParams.get('range')) ? url.searchParams.get('range') : '30';
        const overview = buildPipelineOverview({ jobs: clone(jobs), events: {}, filtered: [{ at: '2026-10-28T09:00:00Z' }], now: new Date('2026-10-30T12:00:00Z'), days: Number(range) });
        return reply({ range, ranges: ['7', '14', '30', '90'], retentionDays: 90, counts: { active: jobs.length, archived: 3, filtered: 12 }, ...overview });
      }
      if (url.searchParams.get('reviewReasons') === '1') return reply({ advance: [], drop: [] });
      if (url.searchParams.get('activity') === '1') return reply({ events: [], hasMore: false, snapshot: 1, stats: {}, usage: { days: [], breakdown: [] } });
      if (url.searchParams.has('id')) { const job = jobs.find(j => j.id === url.searchParams.get('id')); return job ? reply({ job: clone(job) }) : reply({ error: 'Job not found' }, 404); }
      return reply({ jobs: clone(jobs), stages: ['new', 'reviewing', 'applied', 'interviewing', 'offer', 'rejected', 'not_interested', 'expired'], archiveOnStage: ['rejected', 'not_interested', 'expired'],
        archivedCount: 3, activeCount: jobs.length, filteredCount: 12, features: { jevEnabled: true } });
    }
    if (request.method() !== 'POST') return reply({ error: 'Unexpected fixture request' }, 404);
    calls.push(body);
    const job = jobs.find(j => j.id === body.id);
    switch (body.action) {
      case 'apply-proposal': { const item = proposals().find(i => i.id === body.id); const target = jobs.find(j => j.id === item.jobId); target.stage = item.proposedStage;
        if (item.interview) target.interviewTimeline.push({ id: 'tn', ...item.interview, source: 'email', proposalId: item.id, createdAt: '2026-10-28T09:00:00Z', updatedAt: '2026-10-28T09:00:00Z' });
        applied.add(body.id); return reply({ proposal: { id: body.id, state: 'applied' }, job: clone(target), generationErrors: [] }); }
      case 'dismiss-proposal': applied.add(body.id); return reply({ proposal: { id: body.id, state: 'dismissed' } });
      case 'timeline-add': job.interviewTimeline.push({ id: 'new' + job.interviewTimeline.length, ...body.entry, source: 'manual', proposalId: '', createdAt: '2026-10-28T10:00:00Z', updatedAt: '2026-10-28T10:00:00Z' });
        return reply({ id: job.id, revision: 'r', interviewTimeline: clone(job.interviewTimeline) });
      case 'timeline-edit': Object.assign(job.interviewTimeline.find(e => e.id === body.entryId), body.entry); return reply({ id: job.id, revision: 'r', interviewTimeline: clone(job.interviewTimeline) });
      case 'timeline-remove': job.interviewTimeline = job.interviewTimeline.filter(e => e.id !== body.entryId); return reply({ id: job.id, revision: 'r', interviewTimeline: clone(job.interviewTimeline) });
      default: return reply({ error: 'Unexpected fixture action' }, 404);
    }
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', e => { pageErrors.push(e.message); console.error(e.message); });
  return { context, page, calls, jobs, pageErrors };
}
const settle = page => page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addInitScript(() => {
    sessionStorage.setItem('bfit_admin_secret', 'synthetic-fixture');
    window.open = () => ({ location: '', close() {} });
  });
  const jobs = Array.from({ length: 24 }, (_, i) => ({
    id: 'job' + i, company: i ? 'Example company ' + i : 'Example content infrastructure company with a long name',
    role: 'Engineering Manager, Developer Experience and Platform', stage: i === 1 ? 'new' : 'interviewing',
    jobDescription: 'A sufficiently detailed synthetic description for engineering leadership.', notes: '', instructions: '',
    location: 'London', salary: '', createdAt: '2026-09-15T10:00:00Z', sourceUrl: 'https://example.com/jobs/'+i, hasDescription: true, score: 80 - i, scoreBreakdown: {location:100,aiDx:75,leadership:80},
    fitReportId: i === 1 ? '' : 'fit' + i, hasCoverLetter: i !== 1, hasBrief: i !== 1,
    applicationFitUrl: i === 0 ? '/fit/personalised-job0' : undefined,
    applicationCv: i === 1 ? { status: 'missing' } : { publicId: 'personalised-job' + i, fitUrl: '/fit/personalised-job' + i,
      downloadUrl: '/fit/personalised-job' + i + '/cv.pdf', currentVersionId: 'cv-v2', submittedVersionId: i === 2 ? 'cv-v2' : undefined,
      status: i === 2 ? 'needs_review' : 'ready', stale: i === 0, createdAt: '2026-09-29T10:00:00Z' },
    hasResearch: i !== 1, researchStale: true, briefStale: true,
    questions: i ? [] : [{ id: 'q1', q: 'Why this role?', limit: 120, a: 'A synthetic saved answer.' }],
  }));
  if (process.env.ADMIN_UX_CV_SAVED_UNPUBLISHED) {
    jobs[0].applicationCv = { publicId: 'personalised-job0', currentVersionId: '', submittedVersionId: '', status: 'completed',
      latestVersionId: 'cv-v2', latestVersion: { id: 'cv-v2', createdAt: '2026-09-29T10:00:00Z', model: 'gpt-5.6-sol', hasPdf: true, validationStatus: 'valid' },
      run: { status: 'completed', publication: 'saved', versionId: 'cv-v2' } };
  } else if (process.env.ADMIN_UX_CV_GENERAL_FALLBACK) {
    jobs[0].applicationCv = { status: 'missing' };
    jobs[0].generalCv = { available: true, downloadUrl: '/bernardo-raposo-cv.pdf' };
  } else {
    jobs[3].applicationCv.status = 'failed';
    jobs[3].applicationCv.run = { status: 'failed', error: 'Synthetic update failed' };
    jobs[4].applicationCv = { publicId: 'personalised-job4', status: 'completed', currentVersionId: '', submittedVersionId: '',
      latestVersionId: 'cv-v2', latestVersion: { id: 'cv-v2', createdAt: '2026-09-29T10:00:00Z', model: 'gpt-5.6-sol', hasPdf: true, validationStatus: 'valid' },
      run: { status: 'completed', publication: 'saved', versionId: 'cv-v2' } };
    jobs[5].applicationCv = { status: 'missing' };
    jobs[5].generalCv = { available: true, downloadUrl: '/bernardo-raposo-cv.pdf' };
    jobs[6].generalCv = { available: true, downloadUrl: '/bernardo-raposo-cv.pdf' };
    jobs[7].applicationCv = { publicId: 'personalised-job7', status: 'completed', currentVersionId: '', submittedVersionId: '',
      latestVersionId: 'cv-v2', latestVersion: { id: 'cv-v2', createdAt: '2026-09-29T10:00:00Z', model: 'gpt-5.6-sol', hasPdf: true, validationStatus: 'valid' },
      run: { status: 'completed', publication: 'saved', versionId: 'cv-v2' } };
    jobs[7].generalCv = { available: true, downloadUrl: '/bernardo-raposo-cv.pdf' };
    jobs[8].applicationCv = { status: 'missing' };
    jobs[8].generalCv = { available: false };
  }
  jobs[1].jevStale = true;
  jobs[1].jevAssessment = { score: 79, assessedAt: '2026-09-20T10:00:00Z',
    dimensions: ['Responsibilities fit', 'Evidence of capability', 'Seniority and scope', 'Career direction', 'Practical compatibility']
      .map((label, i) => ({ label, score: 79 - i, id: ["responsibilities", "evidence", "scope", "direction", "practical"][i], weight: [30, 30, 15, 5, 20][i], confidence: 0.9 })) };
  let failSave = false, dispatches = 0, reviews = 0, mutations = 0, cvViewTokens = 0, cvViewVersionIds = [], jevRoutesModels = false;
  const errors = [];
  const page = await context.newPage();
  if (process.env.ADMIN_UX_CAPTURE_ONLY) {
    await page.route(/https:\/\/fonts\.(googleapis|gstatic)\.com\//, route => route.abort());
  }
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  page.on('dialog', dialog => dialog.dismiss());
  await context.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url());
    const body = request.postDataJSON();
    const reply = (json, status = 200) => route.fulfill({ status, json });
    if (url.pathname === '/api/admin/jobs') {
      if (request.method() === 'PATCH') {
        mutations++;
        if (failSave) return reply({ error: 'Fixture save failed' }, 500);
        const job = jobs.find(j => j.id === url.searchParams.get('id'));
        if (body.question) Object.assign(job.questions.find(q => q.id === body.question.id), body.question);
        else Object.assign(job, body);
        return reply({ job });
      }
      if (request.method() === 'POST') return reply({ token: 'synthetic-token' });
      if (url.searchParams.has('q')) return reply({ matchingIds: jobs.filter(j => (j.company + j.role).toLowerCase().includes(url.searchParams.get('q').toLowerCase())).map(j => j.id) });
      if (url.searchParams.get('activity') === '1') return reply({
        events: url.searchParams.get('offset') === '0' ? [{id:'e2',title:'Status changed',detail:'new → reviewing <script>unsafe()</script>',at:'2026-09-18T11:00:00Z'}] : [{id:'e1',title:'Added to pipeline',at:'2026-09-15T10:00:00Z'}],
        hasMore: url.searchParams.get('offset') === '0', snapshot: 1789732800000,
        stats: {view:12,copy_link:2,cv_download:3}, usage:{days:[{calls:1,pricedCalls:1,input:100,output:50,estimatedCostMicros:1000}],breakdown:[{kind:'analysis',model:'gpt-5.6-sol',effort:'high',calls:1,output:50,estimatedCostMicros:1000}]}
      });
      if (url.searchParams.has('id')) return reply({ job: jobs.find(j => j.id === url.searchParams.get('id')) });
      return reply({ jobs, stages: ['new', 'reviewing', 'interviewing', 'expired'], archiveOnStage: ['expired'], archivedCount: 0, features: { jevEnabled: true } });
    }
    if (url.pathname === '/api/admin/versions') {
      if (request.method() === 'POST') { mutations++; return reply({ok:true}); }
      if (url.searchParams.has('kind')) return reply({ content: { opening: 'Synthetic saved version content <script>unsafe()</script>' } });
      return reply(Object.fromEntries(['fit','letter','research','brief'].map(kind => [kind, [{vid:'v2',at:'2026-09-15T10:00:00Z',model:'gpt-5.6-sol',active:true,score:78},{vid:'v1',at:'2026-09-01',model:'claude-sonnet-5',active:false,score:88,versionInstructions:'Focus on team leadership <script>unsafe()</script>'}]])));
    }
    if (url.pathname === '/api/admin/cv') {
      const job = jobs.find(j => j.id === (body?.id || url.searchParams.get('id')));
      const versions = [{ versionId: 'cv-v2', createdAt: '2026-09-29T10:00:00Z', model: 'gpt-5.6-sol', hasPdf: true, validation: { status: 'valid' } },
        { versionId: 'cv-v1', createdAt: '2026-09-20T10:00:00Z', model: 'claude-sonnet-5', hasPdf: true, validation: { status: 'valid' } },
        { versionId: 'cv-v0', createdAt: '2026-09-12T10:00:00Z', model: 'gpt-5.6-sol', hasPdf: false, validation: { status: 'needs_review', issues: [{ code: 'missing_evidence', message: 'Add evidence for the required platform leadership experience.' }] } }];
      const cvVersions = process.env.ADMIN_UX_CV_SAVED_UNPUBLISHED ? versions.slice(0, 1) : versions;
      if (request.method() === 'POST' && body.action === 'view-token') { cvViewTokens++; cvViewVersionIds.push(body.versionId); return reply({ previewUrl: '/private/cv-preview?token=fixture', downloadUrl: '/private/cv-download?token=fixture' }); }
      if (request.method() === 'POST' && body.action === 'publish') { mutations++; job.applicationCv.currentVersionId = body.versionId; return reply({ job }); }
      if (url.searchParams.has('version')) return reply({ version: cvVersions.find(version => version.versionId === url.searchParams.get('version')), validation: cvVersions.find(version => version.versionId === url.searchParams.get('version'))?.validation, content: { identity: { name: 'Synthetic Candidate', privateKey: 'never show keys' }, summary: 'A synthetic CV preview.', experience: [{ roleId: 'internal-role-id', title: 'Engineering Manager', company: 'Example company', dates: '2021–2025', bullets: [{ text: 'Led a synthetic team.', evidenceIds: ['internal-evidence-id'] }] }] } });
      return reply({ application: job?.applicationCv || { status: 'missing' }, versions: job?.applicationCv?.currentVersionId || job?.applicationCv?.latestVersionId ? cvVersions : [] });
    }
    if (url.pathname === '/api/admin/reports') return reply({ days: [], breakdown: [] });
    if (url.pathname === '/api/admin/cover' && body?.action === 'review') {
      reviews++;
      return reply({ review: { effectiveKind: body.kind, fingerprint: 'fixture-reviewed', model: body.kind === 'jev-score' ? 'jev-1.13.0' : body.model || 'gpt-6.1-sol',
        routing: jevRoutesModels ? { source: 'jev', reason: 'Standard synthesis uses balanced Sol.' } : null,
        submitLabel: 'Generate analysis', description: body.kind === 'cv' ? 'We’ll tailor a CV to this role using your experience.' : 'We’ll write a cover letter tailored to this role and your experience.', inputSummary: 'Saved fixture inputs',
        publication: 'Becomes active', costText: 'Estimate unavailable. May incur costs.' } });
    }
    if (url.pathname === '/api/admin/cover' && request.method() === 'POST') {
      dispatches++; check('dispatch carries reviewed fingerprint', body.reviewFingerprint === 'fixture-reviewed');
      return reply({ error: 'Synthetic dispatch failure' }, 503);
    }
    return reply({ error: 'Unexpected fixture request' }, 404);
  });
  await page.goto(origin + '/admin.html?job=job0');
  if (process.env.ADMIN_UX_CAPTURE_ONLY) {
    await page.locator('[data-section="materials"]').click();
    await page.locator('#panel-materials').waitFor();
    if (process.env.ADMIN_UX_CV_SAVED_UNPUBLISHED) {
      await page.locator('[data-document="cv"] [data-act="cvversions-toggle"]').click();
      await page.locator('[data-document="cv"] [data-cv-version="cv-v2"]').waitFor();
      if (!process.env.ADMIN_UX_BASELINE) {
        assert.match(await page.locator('[data-document="cv"] [data-summary="cv"]').textContent(), /Saved · not live/);
        assert.equal(await page.locator('[data-document="cv"] [data-act="cvopen"]').textContent(), 'Preview saved CV');
        assert.equal(await page.locator('[data-document="cv"] [data-act="cvdownload"]').textContent(), 'Download saved CV');
        assert.equal(await page.locator('[data-document="cv"] [data-act="cvpublish"]').count(), 1);
      }
    }
    if (process.env.ADMIN_UX_CV_GENERAL_FALLBACK && !process.env.ADMIN_UX_BASELINE) {
      assert.equal((await page.locator('[data-document="cv"] [data-summary="cv"]').textContent()).trim(), 'Fit analysis only · no tailored CV yet');
      assert.equal(await page.locator('[data-document="cv"] [data-act="generalcvdownload"]').getAttribute('href'), '/bernardo-raposo-cv.pdf');
      assert.equal(await page.locator('[data-document="cv"] [data-act="appgenerate"]').textContent(), 'Generate new version');
      assert.equal(await page.locator('[data-document="cv"] [data-act="cvopen"]').count(), 0);
      assert.equal(await page.locator('[data-document="cv"] [data-act="cvdownload"]').count(), 0);
    }
    await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' });
    await page.evaluate(() => document.fonts.ready);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: process.env.ADMIN_UX_SCREENSHOTS + '/' + (process.env.ADMIN_UX_BASELINE ? 'before' : 'after') + '-admin-cv-desktop.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: process.env.ADMIN_UX_SCREENSHOTS + '/' + (process.env.ADMIN_UX_BASELINE ? 'before' : 'after') + '-admin-cv-mobile.png', fullPage: true });
    if (process.env.ADMIN_UX_CV_SAVED_UNPUBLISHED && !process.env.ADMIN_UX_BASELINE) {
      const tokenRequest = page.waitForResponse(response => response.url().includes('/api/admin/cv') && response.request().method() === 'POST');
      await page.locator('[data-document="cv"] [data-act="cvopen"]').click();
      const response = await tokenRequest;
      assert.equal(response.request().postDataJSON().versionId, 'cv-v2');
    }
    console.log('captured synthetic Documents fixture at desktop (1280×900) and mobile (390×844)');
    await browser.close();
    await new Promise(resolve => server.close(resolve));
    process.exit(0);
  }
  const audit = async name => {
    await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))));
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    check(name + ' has no automated WCAG A/AA violations', result.violations.length === 0 ||
      (console.log(JSON.stringify(result.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary })) })), null, 2)), false));
  };
  check('pipeline controls use shadcn components', await page.locator('#search').getAttribute('data-slot') === 'input' &&
    await page.locator('#stagefilter').getAttribute('data-slot') === 'native-select');
  await page.getByRole('button', { name: 'Collapse pipeline sidebar' }).focus();
  await page.keyboard.press('Enter');
  check('desktop pipeline collapses and workspace expands', await page.locator('.admin-shell').evaluate(el =>
    el.classList.contains('pipeline-collapsed') && el.querySelector('.pipeline').getBoundingClientRect().width === 64 &&
    getComputedStyle(el.querySelector('.pipeline-list')).display === 'none' && el.querySelector('.workspace').getBoundingClientRect().width > 1000));
  check('toggle uses a secondary icon button', await page.locator('.pipeline-toggle').getAttribute('data-variant') === 'secondary' &&
    await page.locator('.pipeline-toggle svg').count() === 1);
  check('collapsed pipeline retains the selected role', await page.locator('.role-header').isVisible() && await page.locator('.pipeline-toggle').getAttribute('aria-expanded') === 'false');
  if (process.env.ADMIN_UX_SCREENSHOTS) await page.screenshot({ path: `${process.env.ADMIN_UX_SCREENSHOTS}/pipeline-collapsed.png` });
  await page.reload();
  check('collapsed pipeline survives reload', await page.getByRole('button', { name: 'Expand pipeline sidebar' }).isVisible());
  await page.getByRole('button', { name: 'Expand pipeline sidebar' }).click();
  check('pipeline expands with controls available', await page.locator('#search').isVisible() && await page.locator('.pipeline-toggle').getAttribute('aria-expanded') === 'true');
  if (process.env.ADMIN_UX_SCREENSHOTS) await page.screenshot({ path: `${process.env.ADMIN_UX_SCREENSHOTS}/pipeline-expanded.png` });
  check('approved tab names', (await page.locator('[role="tab"]').allTextContents()).join('|') === 'Overview|Documents|Role details|Activity');
  check('job card score has no repeated label', await page.locator('.pipeline-item .score-tile').first().textContent() === '80');
  check('listing uses an unboxed link variant', await page.locator('.listing-link').getAttribute('data-variant') === 'link');
  check('listing uses actual saved source', await page.locator('.listing-link').getAttribute('href') === 'https://example.com/jobs/0');
  check('document cards isolated from Overview', await page.locator('.material-row').count() === 0);
  await page.locator('.status-edit').click();
  check('status editor uses shadcn Popover', await page.locator('[data-slot="popover-content"]').isVisible());
  await page.locator('[data-act="stage"]').selectOption('reviewing');
  await page.waitForFunction(() => document.querySelector('.role-stage .pipeline-stage')?.textContent === 'Reviewing');
  check('icon status control saves the stage', jobs[0].stage === 'reviewing');
  check('five unassessed shadcn gauges', await page.getByRole('meter').count() === 0 && await page.locator('.score-gauge[data-slot="card"]').count() === 5);
  check('legacy scores are not presented as current dimensions', await page.getByRole('img', {name:'Responsibilities: not assessed',exact:true}).count() === 1);
  for (const label of ['Responsibilities', 'Capability', 'Scope', 'Direction', 'Compatibility']) {
    const trigger = page.getByRole('button', { name: 'About ' + label, exact: true });
    check(label + ' help trigger is icon-only', (await trigger.textContent()).trim() === '');
    await trigger.hover();
    const help = page.locator('.dimension-help-content');
    await help.waitFor();
    check(label + ' explanation opens on hover', await page.getByRole('tooltip').count() === 1);
    await page.mouse.move(0, 0, { steps: 10 });
    await help.waitFor({ state: 'hidden' });
    await trigger.focus();
    await help.waitFor();
    check(label + ' has an accessible explanation', (await help.textContent()).length > 40);
    await page.keyboard.press('Escape');
    await help.waitFor({ state: 'hidden' });
    check(label + ' explanation returns keyboard focus', await trigger.evaluate(el => el === document.activeElement));
  }
  check('reading dimension help does not generate', dispatches === 0);
  const touchSession = await context.newCDPSession(page);
  try {
    await page.setViewportSize({ width: 390, height: 900 });
    await touchSession.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    const tap = async locator => {
      await locator.scrollIntoViewIfNeeded();
      const box = await locator.boundingBox();
      await touchSession.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
      await touchSession.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const trigger = page.getByRole('button', { name: 'About Compatibility', exact: true });
    const help = page.locator('.dimension-help-content');
    await tap(trigger);
    await help.waitFor();
    check('info icon opens a tooltip on touch', await page.getByRole('tooltip').count() === 1);
    await tap(trigger);
    await help.waitFor({ state: 'hidden' });
    check('second tap dismisses dimension help', await help.count() === 0);
    await tap(trigger);
    await help.waitFor();
    await tap(page.locator('.score-gauge').last().locator('p'));
    await help.waitFor({ state: 'hidden' });
    check('outside tap dismisses dimension help without generation', dispatches === 0);
  } finally {
    await touchSession.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await touchSession.detach();
    await page.setViewportSize({ width: 1280, height: 900 });
  }
  check('Overview has no analytics or activity shortcut', await page.locator('#panel-overview .stats, #panel-overview [data-section-link="activity"]').count() === 0);
  await audit('Overview');
  if(process.env.ADMIN_UX_SCREENSHOTS) await page.screenshot({path:process.env.ADMIN_UX_SCREENSHOTS+'/admin-gauges.png'});
  await page.locator('[data-section="activity"]').click();
  await page.locator('.job-usage table').waitFor();
  check('Activity order is analytics, audit, inline usage', (await page.locator('[data-job-activity] h2').allTextContents()).join('|') === 'Analytics summary|Audit log|AI activity & usage');
  check('audit shows exact timestamps and escaped details', await page.locator('.audit-log time').getAttribute('datetime') === '2026-09-18T11:00:00Z' && (await page.locator('.audit-log strong').getAttribute('title')).includes('<script>unsafe()</script>') && await page.locator('.audit-log script').count() === 0);
  await page.locator('[data-activity-more]').click();
  await page.waitForFunction(()=>document.querySelectorAll('.audit-log li').length===2);
  check('older actions append below the latest', (await page.locator('.audit-log li strong').allTextContents()).join('|') === 'Status changed|Added to pipeline');
  check('job usage is inline shadcn table without a dialog', await page.locator('.job-usage [data-slot="table"]').count() === 1 && await page.locator('[role="dialog"]').count() === 0);
  check('audit rows are timestamp-first single lines', await page.locator('.audit-log li').evaluateAll(rows => rows.every(row => row.firstElementChild.tagName === 'TIME' && row.children.length === 2 && getComputedStyle(row.lastElementChild).whiteSpace === 'nowrap')));
  check('analytics summary has three columns', await page.locator('.engagement-summary').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length === 3));
  await audit('Activity');
  if(process.env.ADMIN_UX_SCREENSHOTS) await page.screenshot({path:process.env.ADMIN_UX_SCREENSHOTS+'/admin-activity.png',fullPage:true});
  for(const width of [390,360]) {
    await page.setViewportSize({width,height:900});
    check('analytics stays three columns at '+width, await page.locator('.engagement-summary').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length === 3));
    check('Activity contains wide usage table at '+width, await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.locator('[data-section="overview"]').click();
    check('gauges fit at '+width, await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await audit('Mobile gauges '+width);
    await page.locator('[data-section="activity"]').click();
    await page.locator('.job-usage').waitFor();
  }
  await page.setViewportSize({width:1280,height:900});
  await page.locator('[data-section="overview"]').click();
  await page.locator('#usagebtn').click();
  await page.locator('[data-slot="table"]').waitFor();
  check('usage uses shadcn Table inside Dialog', await page.locator('[role="dialog"] [data-slot="table"]').count() === 1);
  await audit('Usage');
  await page.locator('[data-close]').click();
  await page.locator('[data-section="context"]').click();
  check('context uses shadcn fields and labels', await page.locator('#notes').getAttribute('data-slot') === 'textarea' &&
    await page.locator('label[for="notes"]').getAttribute('data-slot') === 'label');
  await audit('Role context');
  await page.locator('#notes').fill('Draft survives a failed save');
  failSave = true;
  await page.locator('[data-section="materials"]').click();
  check('all admin buttons use shadcn primitives', await page.locator('button:not([data-slot])').count() === 0);
  await page.locator('[data-section="context"]').click();
  check('failed draft survives section navigation', await page.locator('#notes').inputValue() === 'Draft survives a failed save');
  failSave = false;
  await page.locator('#notes').focus();
  await page.locator('#company').focus();
  await page.waitForFunction(() => document.querySelector('[data-save-for="notes"]').textContent === 'Saved');
  await page.locator('[data-section="materials"]').click();
  await page.locator('[data-document="letter"] .version-summary').waitFor();
  check('document cards use shadcn Card', await page.locator('.material-row[data-slot="card"]').count() === 4);
  check('fit analysis and CV share one document card', await page.locator('[data-document="fit"]').count() === 0 &&
    (await page.locator('[data-document="cv"] h3').textContent()) === 'Fit page & CV');
  check('published CV remains live and directly openable', /live/i.test(await page.locator('[data-document="cv"] [data-summary="cv"]').textContent()) &&
    await page.locator('[data-document="cv"] [data-act="cvopen"]').isVisible());
  await page.locator('[data-select-job="job4"]').click();
  await page.locator('[data-section="materials"]').click();
  check('saved unpublished CV is clearly labelled and directly previewable/downloadable',
    (await page.locator('[data-document="cv"] [data-summary="cv"]').textContent()).includes('Saved · not live') &&
    await page.locator('[data-document="cv"] [data-act="cvopen"]').getAttribute('data-version') === 'cv-v2' &&
    await page.locator('[data-document="cv"] [data-act="cvdownload"]').getAttribute('data-version') === 'cv-v2');
  await page.locator('[data-select-job="job3"]').click();
  await page.locator('[data-section="materials"]').click();
  check('failed update keeps the previous public CV reachable', (await page.locator('[data-document="cv"] [data-summary="cv"]').textContent()).includes('Last update failed · current version stays live') &&
    await page.locator('[data-document="cv"] [data-act="cvopen"]').isVisible());
  await page.locator('[data-select-job="job2"]').click();
  await page.locator('[data-section="materials"]').click();
  check('an old review state is not shown as a gate', !/needs review|review before/i.test(await page.locator('[data-document="cv"]').textContent()) &&
    await page.locator('[data-document="cv"] [data-act="cvopen"]').isVisible());
  await page.locator('[data-select-job="job5"]').click();
  await page.locator('[data-section="materials"]').click();
  check('general CV is clearly separate from job-specific generation', (await page.locator('[data-document="cv"] [data-summary="cv"]').textContent()).includes('no tailored CV yet') &&
    await page.locator('[data-document="cv"] [data-act="generalcvdownload"]').getAttribute('href') === '/bernardo-raposo-cv.pdf' &&
    await page.locator('[data-document="cv"] [data-act="appgenerate"]').textContent() === 'Generate new version');
  await page.locator('[data-select-job="job6"]').click();
  await page.locator('[data-section="materials"]').click();
  check('general CV fallback stays hidden when a tailored CV is live', await page.locator('[data-document="cv"] [data-act="cvopen"]').isVisible() &&
    await page.locator('[data-document="cv"] [data-act="generalcvdownload"]').count() === 0);
  await page.locator('[data-select-job="job7"]').click();
  await page.locator('[data-section="materials"]').click();
  check('general CV fallback stays hidden for a valid saved tailored CV', await page.locator('[data-document="cv"] [data-act="cvopen"]').getAttribute('data-version') === 'cv-v2' &&
    await page.locator('[data-document="cv"] [data-act="generalcvdownload"]').count() === 0);
  await page.locator('[data-select-job="job8"]').click();
  await page.locator('[data-section="materials"]').click();
  check('general CV fallback is omitted when the general file is unavailable', await page.locator('[data-document="cv"] [data-act="appgenerate"]').isVisible() &&
    await page.locator('[data-document="cv"] [data-act="generalcvdownload"]').count() === 0);
  await page.locator('[data-select-job="job0"]').click();
  await page.locator('[data-section="materials"]').click();
  await page.locator('[data-document="letter"] .version-summary').waitFor();
  check('fit page prefers the application-specific public link', await page.locator('[data-document="cv"] a.read-link').first().getAttribute('href') === '/fit/personalised-job0');
  check('fit page and CV have open, download and one generate action', await page.locator('[data-document="cv"] [data-act="cvopen"]').isVisible() &&
    await page.locator('[data-document="cv"] [data-act="cvdownload"]').isVisible() && await page.locator('[data-document="cv"] [data-act="appgenerate"]').count() === 1);
  check('CV and letter are separate with no combined action', await page.locator('[data-act="lettercv"]').count() === 0 && await page.locator('[data-document="letter"] [data-act="letteropen"]').isVisible());
  check('live version model and created time shown', (await page.locator('[data-document="letter"] .document-summary').textContent()).includes('Sol'));
  check('saved-document regeneration uses the outline button', await page.locator('[data-document="letter"] [data-act="cover"]').getAttribute('data-variant') === 'outline');
  check('versions use shadcn Collapsible', await page.locator('[data-slot="collapsible"]').count() === 4 &&
    await page.locator('[data-document="cv"] [data-slot="collapsible-trigger"]').count() === 1);
  await page.locator('[data-document="cv"] [data-act="cvversions-toggle"]').click();
  await page.locator('[data-document="cv"] [data-act="cvpreview"]').first().waitFor();
  await page.locator('[data-document="cv"] [data-act="cvpreview"]').first().click();
  await page.locator('[data-document="cv"] .vpreview').getByText('A synthetic CV preview.').waitFor();
  check('CV version preview is authenticated, escaped and omits internal identifiers', await page.locator('[data-document="cv"] .vpreview script').count() === 0 &&
    (await page.locator('[data-document="cv"] .vpreview').first().textContent()).includes('Led a synthetic team.') &&
    !(await page.locator('[data-document="cv"] .vpreview').first().textContent()).includes('internal-role-id') &&
    !(await page.locator('[data-document="cv"] .vpreview').first().textContent()).includes('never show keys'));
  check('unusable review drafts are not listed as versions', await page.locator('[data-document="cv"] [data-cv-version="cv-v0"]').count() === 0 &&
    await page.locator('[data-document="cv"] .cv-review-needed').count() === 0);
  await page.locator('[data-document="cv"] [data-act="cvversion-download"]').last().waitFor();
  check('valid historical versions have a separate download action', await page.locator('[data-document="cv"] [data-act="cvversion-download"]').count() === 2);
  if (process.env.ADMIN_UX_SCREENSHOTS) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: process.env.ADMIN_UX_SCREENSHOTS + '/after-admin-cv-desktop.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: process.env.ADMIN_UX_SCREENSHOTS + '/after-admin-cv-mobile.png', fullPage: true });
    await page.setViewportSize({ width: 1280, height: 900 });
  }
  await Promise.all([page.waitForResponse(response => response.url().includes('/api/admin/cv') && response.request().method() === 'POST' && response.request().postDataJSON()?.versionId === 'cv-v1'),
    page.locator('[data-act="cvversion-download"][data-version="cv-v1"]').click()]);
  check('historical CV download requests the selected saved version', cvViewTokens === 1);
  await Promise.all([page.waitForResponse(response => response.url().includes('/api/admin/cv') && response.request().method() === 'POST' && response.request().postDataJSON()?.action === 'view-token'), page.locator('[data-act="cvopen"]').click()]);
  await Promise.all([page.waitForResponse(response => response.url().includes('/api/admin/cv') && response.request().method() === 'POST' && response.request().postDataJSON()?.action === 'view-token'), page.locator('[data-act="cvdownload"]').click()]);
  check('Open CV and Download CV use authenticated version links', cvViewTokens === 3);
  const mutationsBeforePublish = mutations;
  await Promise.all([page.waitForResponse(response => response.url().includes('/api/admin/cv') && response.request().method() === 'POST' && response.request().postDataJSON()?.action === 'publish'),
    page.locator('[data-document="cv"] [data-act="cvpublish"]').first().click()]);
  check('publishing a previous CV version requires an explicit action', mutations === mutationsBeforePublish + 1);
  await audit('Documents');
  await page.locator('[data-act="letteropen"]').click();
  await page.locator('[data-act="briefopen"]').click();
  await page.locator('[data-act="researchopen"]').click();
  check('opening stale outputs dispatches nothing', dispatches === 0 && reviews === 0);
  await page.locator('[data-act="cover"]').click();
  await page.locator('[data-review-submit]:enabled').waitFor();
  check('review uses the shadcn Dialog', await page.locator('[role="dialog"]').getAttribute('data-slot') === 'dialog-content');
  check('dialog removes verbose copy below model', await page.locator('[data-review-body]').textContent().then(t => !t.includes('Output and versions') && !t.includes('Cost estimate unavailable')));
  check('review explains the result in a natural paragraph', await page.locator('.review-description').textContent() === 'We’ll write a cover letter tailored to this role and your experience.' && await page.locator('[data-review-body] ol').count() === 0 && !(await page.locator('[data-review-body]').textContent()).includes('Work to run'));
  await page.locator('[data-version-instructions]').fill('Highlight mentoring and platform ownership');
  await page.locator('[data-review-submit]:enabled').waitFor();
  await page.locator('[data-review-model]').selectOption('claude-sonnet-5-5');
  await page.locator('[data-review-submit]:enabled').waitFor();
  check('version instructions survive model changes', await page.locator('[data-version-instructions]').inputValue() === 'Highlight mentoring and platform ownership');
  await audit('Generation review');
  if (process.env.ADMIN_UX_SCREENSHOTS) await page.screenshot({path: `${process.env.ADMIN_UX_SCREENSHOTS}/admin-review.png`});
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    check('dialog traps focus, step ' + i, await page.evaluate(() => !!document.activeElement.closest('[role="dialog"]')));
  }
  await page.keyboard.press('Escape');
  check('cancelled review dispatches nothing', dispatches === 0 && reviews >= 1);
  check('dialog restores trigger focus', await page.locator('[data-act="cover"]').evaluate(el => el === document.activeElement));
  await page.locator('[data-section="materials"]').click();
  await page.locator('[data-document="brief"] [data-act="versions-toggle"]').click();
  await page.locator('[data-document="brief"] [data-act="verpreview"]').last().click();
  await page.getByText('Synthetic saved version content', { exact: false }).waitFor();
  check('version preview renders content without dispatch', dispatches === 0);
  await page.locator('[data-document="brief"] .version-instructions summary').click();
  check('additional version instructions are visible and escaped', await page.locator('[data-document="brief"] .version-instructions p').textContent() === 'Focus on team leadership <script>unsafe()</script>');
  const beforePublish = mutations;
  await page.locator('[data-document="brief"] [data-act="veruse"]').click();
  await page.waitForFunction(() => document.querySelector('.row-status')?.textContent !== 'Switching…');
  check('publishing a saved version calls the existing API', mutations === beforePublish + 1);
  await page.locator('[data-document="brief"] [data-act="versions-toggle"]').waitFor();
  check('expanded versions survive refresh', await page.locator('[data-document="brief"] [data-slot="collapsible"]').getAttribute('data-state') === 'open');
  await page.locator('[data-section="activity"]').focus();
  await page.keyboard.press('Home');
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-section') === 'overview' && document.activeElement.getAttribute('aria-selected') === 'true');
  check('Home key selects and focuses Overview', await page.locator('[data-section="overview"]').evaluate(el => el.getAttribute('aria-selected') === 'true' && el === document.activeElement));
  await page.locator('#search').fill('Example');
  await page.waitForTimeout(350);
  check('search retains focus after response', await page.locator('#search').evaluate(el => el === document.activeElement));
  await page.locator('#search').fill('');
  check('clearing search retains focus', await page.locator('#search').evaluate(el => el === document.activeElement));
  check('desktop list scrolls independently', await page.locator('.pipeline-list').evaluate(el => el.scrollHeight > el.clientHeight));
  check('long pipeline entries contain their text', await page.locator('.pipeline-item').evaluateAll(items => items.every(el => el.scrollHeight <= el.clientHeight + 1)));
  await page.locator('[data-section="materials"]').click();
  failSave = true;
  await page.locator('[data-act="qtext"]').fill('A changed question kept after failure');
  await page.locator('[data-section="overview"]').click();
  await page.locator('[data-section="materials"]').click();
  check('failed question draft survives navigation', await page.locator('[data-act="qtext"]').inputValue() === 'A changed question kept after failure');
  failSave = false;
  await page.locator('[data-act="qtext"]').focus();
  await page.locator('[data-section="overview"]').click();
  await page.locator('[data-section="materials"]').click();
  const mutationsBeforeCancel = mutations;
  await page.locator('[data-act="qdel"]').click();
  await page.locator('[role="alertdialog"]').waitFor();
  await audit('Destructive confirmation');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  check('destructive cancellation makes no mutation', mutations === mutationsBeforeCancel);
  await page.locator('[data-act="qdraft"]').click();
  await page.locator('[data-review-submit]:enabled').waitFor();
  check('economy preference uses shadcn Checkbox', await page.locator('[data-review-economy]').getAttribute('data-slot') === 'checkbox');
  await page.locator('[data-review-economy]').click();
  await page.waitForFunction(() => localStorage.getItem('fit.economyAnswers') === 'false');
  await page.locator('[data-review-submit]:enabled').waitFor();
  await audit('Answer review');
  await page.keyboard.press('Escape');
  await page.locator('[data-select-job="job1"]').click();
  await page.locator('[data-section="materials"]').click();
  check('a new role offers one combined generation', await page.locator('[data-document="cv"] [data-act="appgenerate"]').textContent() === 'Generate fit page & CV');
  await page.locator('[data-act="appgenerate"]').click();
  await page.locator('[data-review-submit]:enabled').waitFor();
  check('application review has one instructions field for both documents', await page.locator('[data-version-instructions]').count() === 1 &&
    /fit analysis and the CV/.test(await page.locator('[data-version-instructions]').getAttribute('placeholder')) &&
    await page.locator('[data-review-model]').count() === 0);
  await page.locator('[data-review-submit]:enabled').click();
  await page.getByRole('alert').filter({ hasText: 'Synthetic dispatch failure' }).waitFor();
  check('explicit submission dispatches once', dispatches === 1);
  await page.keyboard.press('Escape');
  await page.locator('[data-select-job="job0"]').click();
  for (const width of [1280, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 900 });
    if (width <= 900) check('desktop collapse control is hidden on mobile at ' + width, !(await page.locator('.pipeline-toggle').isVisible()));
    check('CV open and download actions fit at ' + width, await page.locator('[data-document="cv"] [data-act="cvopen"]').isVisible() && await page.locator('[data-document="cv"] [data-act="cvdownload"]').isVisible());
    check('combined CV and letter action stays removed at ' + width, await page.locator('[data-act="lettercv"]').count() === 0);
    check('document actions use single-line labels and a separate regeneration row at ' + width, await page.evaluate(() => {
      return [...document.querySelectorAll('.material-row[data-document]')].every(card => {
        const actions = [...card.querySelectorAll('.material-actions > [data-slot="button"]')];
        if (actions.some(button => button.scrollWidth > button.clientWidth + 1)) return false;
        const generation = actions.find(button => button.classList.contains('generation'));
        const opens = actions.filter(button => !button.classList.contains('generation'));
        return !generation || !opens.length || opens.every(button => button.getBoundingClientRect().bottom < generation.getBoundingClientRect().top);
      });
    }));
    check('no horizontal overflow at ' + width, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (width === 390) await audit('Mobile materials');
    if (process.env.ADMIN_UX_SCREENSHOTS) await page.screenshot({ path: `${process.env.ADMIN_UX_SCREENSHOTS}/admin-${width}.png`, fullPage: true });
  }
  await page.locator('[data-act="back"]').click();
  check('mobile back shows pipeline', await page.locator('.pipeline').isVisible());
  jobs[0].jevAssessment = { assessedAt: '2026-09-19T12:00:00Z', score: 73, provisional: true,
    dimensions: ['Responsibilities fit', 'Evidence of capability', 'Seniority and scope', 'Career direction', 'Practical compatibility'].map((label, i) => ({ label, score: i === 4 ? 50 : 75, weight: [25,25,20,20,10][i], confidence: i === 4 ? 0.59 : 0.9 })),
    posting: { choice: 'partial' }, constraint: { choice: 'unknown' } };
  jobs[0].score = 73;
  jobs[0].overviewSummary = {assessedAt: jobs[0].jevAssessment.assessedAt, position: 'Lead the engineering team building a content platform. Partner with product and design on developer workflows.', fit: 'Leadership and developer experience align well. Confirm travel expectations before proceeding; practical compatibility is the main trade-off.'};
  await page.goto(origin + '/admin.html?job=job0');
  await page.locator('[data-act="jevscore"]').waitFor();
  check('saved overview summary is visible', await page.locator('.overview-summary').textContent().then(t => t.includes('Lead the engineering team') && t.includes('Confirm travel expectations')));
  check('Overview is free of shortcuts and cost legends', await page.locator('.overview-actions, .generation-legend').count() === 0 && !(await page.locator('#panel-overview').textContent()).includes('Jev'));
  check('Assess fit has an AI icon and neutral label', await page.locator('[data-act="jevscore"] svg').count() === 1 && (await page.locator('[data-act="jevscore"]').textContent()).trim() === 'Assess fit');
  check('five Jev dimensions render', await page.locator('.score-gauge').count() === 5);
  check('repeated evidence explanation is absent', await page.locator('.dimension-warning').count() === 0);
  check('lower confidence retains the saved practical score', await page.getByRole('meter', { name: 'Compatibility', exact: true }).getAttribute('aria-valuenow') === '50');
  check('confidence remains visible', await page.getByText('Model confidence: 90%', {exact:true}).count() === 4);
  check('confidence is plain help text without a review flag', await page.locator('.assessment-dimension').filter({ hasText: 'Model confidence: 59%' }).count() === 1 &&
    !(await page.locator('.jev-gauges').textContent()).includes('Review rating'));
  check('posting warnings avoid invented dimension gaps', await page.locator('#panel-overview .assessment-warning').textContent().then(t => t.includes('Review the job description') && t.includes('The job description has too little detail') && !t.includes('Travel and working arrangements')));
  check('pipeline shows a compact accessible warning', await page.locator('[data-select-job="job0"] .assessment-status').getAttribute('aria-label') === 'Provisional score; see Fit assessment for details' && await page.locator('[data-select-job="job0"] .assessment-status').textContent() === '⚠');
  check('role header shows a compact accessible warning', await page.locator('.role-header .assessment-status').getAttribute('aria-label') === 'Provisional score; see Fit assessment for details' && await page.locator('.role-header .assessment-status').textContent() === '⚠');
  for (const width of [360, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    check('five dimensions and warnings fit at ' + width, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.ADMIN_UX_SCREENSHOTS) {
      await page.screenshot({ path: process.env.ADMIN_UX_SCREENSHOTS + '/jev-' + width + '.png', fullPage: true });
      if (width === 1280) {
        await page.locator('.overview-summary').scrollIntoViewIfNeeded();
        await page.screenshot({ path: process.env.ADMIN_UX_SCREENSHOTS + '/overview-summary-desktop.png' });
      }
    }
  }
  await page.setViewportSize({ width: 360, height: 900 });
  await audit('Jev assessment mobile');
  const writingModel = await page.evaluate(() => localStorage.getItem('fit.model'));
  await page.locator('[data-act="jevscore"]').click();
  await page.locator('[data-review-submit]:enabled').waitFor();
  check('Jev review has a fixed model', await page.locator('[data-review-model]').count() === 0);
  check('Jev preserves writing-model preference', await page.evaluate(() => localStorage.getItem('fit.model')) === writingModel);
  await audit('Jev review');
  await page.keyboard.press('Escape');
  jevRoutesModels = true;
  await page.goto(origin + '/admin.html?job=job1');
  await page.locator('[data-section="materials"]').waitFor();
  await page.locator('[data-section="materials"]').click();
  await page.locator('[data-act="appgenerate"]').click();
  await page.locator('[data-review-submit]:enabled').waitFor();
  check('automatic writing routing stays behind the scenes', !(await page.locator('[role="dialog"]').textContent()).includes('Jev'));
  check('Jev selected writer is fixed in review', await page.locator('[data-review-model]').count() === 0);
  await audit('Jev model selection');
  await page.keyboard.press('Escape');
  const beforeNotice = { dispatches, mutations };
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(origin + '/admin.html?job=job0&stage=interviewing');
    const notice = page.locator('.workspace > .notice');
    await notice.waitFor();
    check('filtered-out notice uses the content column at ' + width, await notice.evaluate(el => {
      const description = el.querySelector('[data-slot="alert-description"]');
      if (!description) return false;
      const range = document.createRange();
      range.selectNodeContents(description.firstChild);
      return description.getBoundingClientRect().width > el.getBoundingClientRect().width * 0.8 &&
        range.getBoundingClientRect().height < 70 && el.getBoundingClientRect().height < 150;
    }));
    check('filtered-out role stays open at ' + width, await page.locator('.role-header').isVisible());
    check('notice stays within the viewport at ' + width, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await audit('Filtered-out role ' + width);
    if (process.env.ADMIN_UX_SCREENSHOTS) await page.screenshot({ path: process.env.ADMIN_UX_SCREENSHOTS + '/notice-' + width + '.png' });
    await notice.getByRole('button', { name: 'Return to the list' }).click();
    check('notice return action restores the list at ' + width, await page.locator('.pipeline').isVisible() && await page.locator('.workspace > .notice').count() === 0);
  }
  check('notice navigation does not generate or mutate', dispatches === beforeNotice.dispatches && mutations === beforeNotice.mutations);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(origin + '/admin.html?job=job1');
    await page.locator('.role-header .score-tile').waitFor();
    check('outdated saved score remains visible in role header at ' + width,
      await page.locator('.role-header .score-tile').textContent() === '79' &&
      (await page.locator('.role-header .score-tile').getAttribute('aria-label')).includes('outdated assessment'));
    check('outdated saved dimensions remain visible at ' + width,
      await page.getByRole('meter').count() === 5 &&
      await page.getByRole('meter', { name: 'Responsibilities' }).getAttribute('aria-valuenow') === '79' &&
      (await page.locator('#panel-overview').textContent()).includes('Outdated'));
    if (width === 390) await page.locator('[data-act="back"]').click();
    check('outdated saved score remains visible in pipeline at ' + width,
      await page.locator('[data-select-job="job1"] .score-tile').textContent() === '79' &&
      (await page.locator('[data-select-job="job1"] .score-tile').getAttribute('aria-label')).includes('outdated assessment'));
    check('outdated score layout fits at ' + width,
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.ADMIN_UX_SCREENSHOTS) await page.screenshot({ path: process.env.ADMIN_UX_SCREENSHOTS + '/outdated-score-' + width + '.png' });
  }
  {
    // Desktop Pipeline board: columns replace the stage dropdown; mobile keeps the list.
    const { BOARD_COLUMNS, groupByColumn } = await import('../public/pipeline-board.js');
    jobs[2].stage = jobs[3].stage = jobs[4].stage = jobs[5].stage = 'reviewing'; // 2 and 3 have a fit page and live CV
    jobs[6].cvRun = { runId: 'cv-run-6', status: 'running' };
    const expected = groupByColumn(jobs.filter(job => !['expired'].includes(job.stage)));
    const boardPage = await context.newPage();
    boardPage.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
    await boardPage.setViewportSize({ width: 1280, height: 800 });
    await boardPage.goto(origin + '/admin.html?collection=jobs');
    await boardPage.evaluate(() => localStorage.removeItem('fit.pipeline.view'));
    await boardPage.reload();
    await boardPage.locator('.pipeline-item').first().waitFor();
    const box = selector => boardPage.locator(selector).first().evaluate(el => {
      const c = getComputedStyle(el), r = el.getBoundingClientRect();
      return { h: r.height, border: c.borderTopWidth + ' ' + c.borderTopColor, radius: c.borderTopLeftRadius, bg: c.backgroundColor, font: c.fontSize };
    });
    const [dropdown, sortBtn, listBtn, boardBtn] = [await box('#stagefilter'), await box('.sort-trigger'), await box('[data-view="list"]'), await box('[data-view="board"]')];
    check('view switch sits in the control row with a name and pressed state', await boardPage.locator('.pipeline-filter-row [role="group"][aria-label="Pipeline view"] button').count() === 2 &&
      await boardPage.getByRole('button', { name: 'List view' }).getAttribute('aria-pressed') === 'true' &&
      await boardPage.getByRole('button', { name: 'Board view' }).getAttribute('aria-pressed') === 'false');
    check('view switch matches the sort button and dropdown box', [sortBtn, listBtn, boardBtn].every(b => b.h === dropdown.h && b.h === 44 && b.radius === dropdown.radius) &&
      boardBtn.border === dropdown.border && boardBtn.bg === dropdown.bg && boardBtn.font === dropdown.font); // the pressed List button differs only by its accent border and tint
    console.log('control sizes at 1280', JSON.stringify({ dropdown, sortBtn, listBtn, boardBtn }));
    await boardPage.getByRole('button', { name: 'Board view' }).click();
    await boardPage.locator('[data-board]').waitFor();
    check('board shows one labelled column per active stage', await boardPage.locator('[data-board-column]').count() === 6 &&
      (await boardPage.locator('[data-board-column] h2').allTextContents()).join('|') === 'New|Reviewing|Ready to apply|Applied|Interviewing|Offer' &&
      await boardPage.getByRole('region', { name: 'Ready to apply' }).count() === 1 && await boardPage.getByRole('list', { name: 'Ready to apply roles' }).count() === 1);
    for (const column of BOARD_COLUMNS) {
      const ids = expected[column.id].map(job => job.id).sort().join();
      check('board column ' + column.label + ' holds ' + expected[column.id].length + ' roles', await boardPage.locator('[data-board-column="' + column.id + '"]').evaluate(el =>
        el.querySelector('.board-count').textContent + '|' + [...el.querySelectorAll('[data-select-job]')].map(b => b.getAttribute('data-select-job')).sort().join()) === expected[column.id].length + '|' + ids);
    }
    check('ready to apply is derived from fit page and live CV', ['job2', 'job3'].every(id => expected.ready.some(job => job.id === id)) && ['job4', 'job5'].every(id => expected.reviewing.some(job => job.id === id)) &&
      !expected.ready.some(job => ['job4', 'job5'].includes(job.id)));
    check('column header names what is running', await boardPage.locator('[data-board-column="interviewing"] .board-activity').textContent() === '1 CV generating' &&
      await boardPage.locator('[data-board-column="offer"] .board-activity').count() === 0);
    check('board hides the stage dropdown and keeps search and sort', await boardPage.locator('#stagefilter').count() === 0 && await boardPage.locator('#search').isVisible() && await boardPage.locator('.sort-trigger').isVisible());
    check('board reuses the existing card and score tile', await boardPage.locator('[data-board] .pipeline-item .score-tile').count() > 5 && await boardPage.locator('[data-board] .pipeline-item').first().evaluate(el => el.tagName === 'BUTTON' && el.getAttribute('data-slot') === 'button'));
    check('empty columns show a quiet empty state', await boardPage.locator('[data-board-column="offer"] .board-empty').textContent() === 'Nothing here yet');
    check('board scrolls inside its area, not the page', await boardPage.evaluate(() => { const b = document.querySelector('[data-board]'); return b.scrollWidth > b.clientWidth && getComputedStyle(b).overflowX === 'auto' && document.documentElement.scrollWidth <= innerWidth; }));
    check('the choice is remembered on this browser', await boardPage.evaluate(() => localStorage.getItem('fit.pipeline.view')) === 'board');
    await boardPage.locator('#search').fill('company 2');
    await boardPage.locator('[data-board-column="ready"] [data-select-job="job3"]').waitFor({ state: 'detached' });
    check('search filters board cards', await boardPage.locator('[data-board-column="ready"] [data-select-job="job2"]').count() === 1);
    await boardPage.locator('#search').fill('');
    await boardPage.locator('[data-board-column="ready"] [data-select-job="job3"]').waitFor();
    await boardPage.locator('.sort-trigger').click();
    await boardPage.getByRole('button', { name: 'Lowest score' }).click();
    check('sort applies within columns', (await boardPage.locator('[data-board-column="interviewing"] .score-tile').allTextContents()).map(Number).every((n, i, all) => !i || all[i - 1] <= n));
    await boardPage.locator('.sort-trigger').click();
    await boardPage.getByRole('button', { name: 'Highest score' }).click();
    await boardPage.reload();
    await boardPage.locator('[data-board]').waitFor();
    check('board survives reload', await boardPage.getByRole('button', { name: 'Board view' }).getAttribute('aria-pressed') === 'true');
    await boardPage.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important}' });
    const boardAudit = await new AxeBuilder({ page: boardPage }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    check('board has no automated WCAG A/AA violations', boardAudit.violations.length === 0 || (console.log(JSON.stringify(boardAudit.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) })))), false));
    await boardPage.getByRole('button', { name: /Example company 3/ }).focus();
    await boardPage.keyboard.press('Enter');
    await boardPage.locator('.role-header').waitFor();
    check('selecting a card opens the existing workspace with the list', await boardPage.locator('[data-board]').count() === 0 && await boardPage.locator('.workspace .role-header').isVisible() &&
      await boardPage.locator('[data-select-job="job3"].selected').count() === 1 && new URL(boardPage.url()).searchParams.get('job') === 'job3');
    check('opened role leaves the saved board choice alone', await boardPage.evaluate(() => localStorage.getItem('fit.pipeline.view')) === 'board' && await boardPage.getByRole('button', { name: 'List view' }).getAttribute('aria-pressed') === 'true');
    await boardPage.getByRole('button', { name: 'Board view' }).click();
    await boardPage.locator('[data-board]').waitFor();
    check('the switch returns from a role to the board', !new URL(boardPage.url()).searchParams.has('job') && await boardPage.locator('.workspace').count() === 0);
    await boardPage.goBack();
    await boardPage.locator('.workspace .role-header').waitFor();
    check('browser Back returns to the opened role', new URL(boardPage.url()).searchParams.get('job') === 'job3');
    await boardPage.getByRole('button', { name: 'Board view' }).click();
    await boardPage.setViewportSize({ width: 390, height: 844 });
    await boardPage.locator('#stagefilter').waitFor();
    check('mobile keeps the list with the stage dropdown and no switch', await boardPage.locator('[data-board]').count() === 0 && await boardPage.locator('[data-view]').count() === 0 && await boardPage.locator('#stagefilter').isVisible());
    const mobile = [await box('#stagefilter'), await box('.sort-trigger')];
    console.log('control sizes at 390', JSON.stringify(mobile));
    check('mobile page has no horizontal scroll', await boardPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await boardPage.setViewportSize({ width: 1280, height: 800 });
    await boardPage.locator('[data-board]').waitFor();
    check('returning to desktop brings the board back', await boardPage.locator('[data-view]').count() === 2);
    await boardPage.locator('[data-collection="archive"]').click();
    await boardPage.locator('#stagefilter').waitFor();
    check('Archive keeps the list and has no switch', await boardPage.locator('[data-board]').count() === 0 && await boardPage.locator('[data-view]').count() === 0);
    await boardPage.setViewportSize({ width: 1440, height: 900 });
    await boardPage.evaluate(() => localStorage.removeItem('fit.pipeline.view'));
    await boardPage.close();
  }
  {
    // Email status proposals on the role, manual questions, the interview timeline, and no Needs you (stubbed API).
    const fx = await proposalsFixture(browser);
    const { page: np, calls } = fx;
    const last = () => calls[calls.length - 1];
    const box = (page, selector) => page.locator(selector).first().evaluate(el => { const c = getComputedStyle(el), r = el.getBoundingClientRect();
      return { h: Math.round(r.height), w: Math.round(r.width), radius: c.borderTopLeftRadius, border: c.borderTopWidth + ' ' + c.borderTopColor, bg: c.backgroundColor, font: c.fontSize }; });
    await np.goto(origin + '/admin.html?collection=needs');
    await np.locator('.jobs-tabs').waitFor();
    const tabs = await np.locator('.jobs-tabs button').allTextContents();
    check('an old Needs you link opens Active, and Jobs has no Needs you tab', tabs.join('|') === 'Active3|Filtered12|Archive3' &&
      await np.locator('.jobs-tabs [data-collection="active"]').getAttribute('aria-current') === 'page', tabs);
    check('pipeline cards carry no agent badge or question', !/Agent:|Moved by agent|hybrid role workable/.test(await np.locator('.pipeline-list').textContent()));
    // A role with an open proposal leads its Overview with it.
    await np.goto(origin + '/admin.html?job=ap1&section=overview');
    const pr1 = np.locator('[data-proposal-id="pr1"]');
    await pr1.waitFor();
    check('the role Overview shows its email update with summary, stage badges, email and interview', await pr1.evaluate(el => ['Email update', 'invited you to a final round', 'Applied', 'Interviewing', 'Final round invitation', 'recruiter@contoso.example', 'Final round'].every(t => el.textContent.includes(t))) &&
      await pr1.locator('a.read-link').getAttribute('href') === 'https://mail.google.com/mail/u/0/#all/thread1' && await np.locator('[data-proposal-id]').count() === 1);
    await settle(np);
    const sizes = { card: await box(np, '.proposal-card'), listCard: await box(np, 'button.pipeline-item'), apply: await box(np, '[data-px-act="apply"]'), dismiss: await box(np, '[data-px-act="dismiss"]'),
      tlAdd: await box(np, '[data-tl-act="add"]'), tlRemove: await box(np, '[data-tl-act="remove"]') };
    check('the email update reuses the pipeline card box', sizes.card.radius === sizes.listCard.radius && sizes.card.border.split(' ')[0] === sizes.listCard.border.split(' ')[0] && sizes.card.bg === sizes.listCard.bg);
    check('its buttons match the timeline buttons', sizes.apply.h === 44 && sizes.dismiss.h === 44 && sizes.apply.radius === sizes.tlAdd.radius && sizes.apply.bg === sizes.tlAdd.bg &&
      sizes.dismiss.border === sizes.tlRemove.border && sizes.dismiss.bg === sizes.tlRemove.bg);
    console.log('email update sizes at 1440', JSON.stringify(sizes));
    await np.locator('[data-px-id="pr1"][data-px-act="apply"]').click();
    await pr1.waitFor({ state: 'detached' });
    check('Apply sends apply-proposal (no confirmation for a plain move)', JSON.stringify(last()) === JSON.stringify({ action: 'apply-proposal', id: 'pr1' }));
    check('apply shows a status toast', await np.getByText('Contoso Cloud moved to Interviewing.').count() >= 1);
    await np.goto(origin + '/admin.html?job=ap2&section=overview');
    await np.locator('[data-proposal-id="pr2"]').waitFor();
    await np.locator('[data-px-id="pr2"][data-px-act="apply"]').click();
    await np.getByRole('alertdialog').waitFor();
    check('a move to Reviewing confirms and names CV generation', (await np.getByRole('alertdialog').textContent()).includes('starts its fit page and tailored CV'));
    await np.getByRole('button', { name: 'Cancel' }).click();
    check('cancelling the confirmation sends nothing', calls.filter(c => c.action === 'apply-proposal').length === 1);
    await np.locator('[data-px-id="pr2"][data-px-act="dismiss"]').click();
    await np.locator('[data-proposal-id="pr2"]').waitFor({ state: 'detached' });
    check('Dismiss sends dismiss-proposal and the update leaves', JSON.stringify(last()) === JSON.stringify({ action: 'dismiss-proposal', id: 'pr2' }));
    // Retired features stay hidden even where old data remains on the role.
    await np.goto(origin + '/admin.html?job=nw1&section=overview');
    await np.locator('.role-header').waitFor();
    check('no Agent recommendation card on a role with an old review', await np.locator('[data-agent-review], [data-agent-decide]').count() === 0);
    await np.locator('[data-section="materials"]').click();
    await np.locator('.question-list').waitFor();
    check('Documents keeps the manual application questions and drops the automatic checklist', await np.locator('.posting-check, [data-pc-act], [data-pc-paste]').count() === 0 &&
      (await np.locator('.question-list').textContent()).includes('Why do you want to lead engineering at Northwind?') && await np.getByRole('button', { name: 'Add a question' }).count() === 1);
    // Timeline.
    await np.goto(origin + '/admin.html?job=ap1&section=overview');
    await np.locator('.interview-timeline').waitFor();
    check('timeline lists dated entries with source badges', (await np.locator('.timeline-entry').count()) === 3 && (await np.locator('.timeline-entry').first().textContent()).includes('Email') && (await np.locator('.timeline-entry').nth(1).textContent()).includes('Manual') && (await np.locator('.timeline-entry').nth(2).textContent()).includes('Final round'));
    await np.locator('[data-tl-entry="t2"][data-tl-notes]').fill('Prepare the platform strategy.');
    await np.locator('[data-tl-act="add"]').focus();
    await np.getByText('Saved', { exact: true }).first().waitFor();
    check('editing notes sends timeline-edit on leaving the field', JSON.stringify(last()) === JSON.stringify({ action: 'timeline-edit', id: 'ap1', entryId: 't2', entry: { notes: 'Prepare the platform strategy.' } }));
    await np.locator('[data-tl-field="date"]').fill('2026-11-03');
    await np.locator('[data-tl-field="round"]').fill('Final round');
    await np.locator('[data-tl-field="kind"]').selectOption('video');
    await np.locator('[data-tl-field="notes"]').fill('Meet the VP of Product.');
    const tlInput = await box(np, '[data-tl-field="round"]'), tlSelect = await box(np, '[data-tl-field="kind"]'), tlButton = await box(np, '[data-tl-act="add"]');
    await np.locator('[data-tl-act="add"]').click();
    await np.locator('.timeline-entry').nth(3).waitFor();
    check('Add entry sends timeline-add and lists it', JSON.stringify(last()) === JSON.stringify({ action: 'timeline-add', id: 'ap1', entry: { date: '2026-11-03', round: 'Final round', kind: 'video', notes: 'Meet the VP of Product.' } }));
    await np.locator('[data-tl-act="remove"]').nth(3).click();
    await np.getByRole('alertdialog').getByRole('button', { name: 'Remove interview' }).click();
    await np.locator('.timeline-entry').nth(3).waitFor({ state: 'detached' });
    check('Remove confirms and sends timeline-remove', last().action === 'timeline-remove' && last().id === 'ap1' && last().entryId === 'new3');
    await np.locator('[data-section="context"]').click();
    const ctxInput = await box(np, '#role');
    check('timeline inputs match Role details inputs', tlInput.h === ctxInput.h && tlSelect.h === ctxInput.h && tlInput.h === 44 && tlInput.radius === ctxInput.radius && tlInput.border === ctxInput.border && tlInput.bg === ctxInput.bg && tlButton.h === 44);
    console.log('timeline sizes at 1440', JSON.stringify({ tlInput, tlSelect, tlButton, ctxInput }));
    // Mobile.
    const fresh = await proposalsFixture(browser);
    const mp = fresh.page;
    await mp.setViewportSize({ width: 390, height: 844 });
    await mp.goto(origin + '/admin.html?job=ap1&section=overview');
    await mp.locator('.proposal-card').waitFor();
    const m = { apply: await box(mp, '[data-px-act="apply"]'), dismiss: await box(mp, '[data-px-act="dismiss"]'), card: await box(mp, '.proposal-card'), panel: await box(mp, '#panel-overview') };
    check('mobile email update buttons are 44px and the card fits', m.apply.h === 44 && m.dismiss.h === 44 && m.card.w <= m.panel.w && await mp.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    console.log('email update sizes at 390', JSON.stringify(m));
    const mt = { input: await box(mp, '[data-tl-field="round"]'), select: await box(mp, '[data-tl-field="kind"]'), add: await box(mp, '[data-tl-act="add"]') };
    check('mobile timeline fields stack at 44px without sideways scroll', mt.input.h === 44 && mt.select.h === 44 && mt.add.h === 44 && mt.input.w === mt.select.w && await mp.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    console.log('timeline sizes at 390', JSON.stringify(mt));
    await mp.setViewportSize({ width: 1440, height: 900 });
    await mp.goto(origin + '/admin.html?job=ap1&section=overview');
    await mp.locator('.proposal-card').waitFor();
    await settle(mp);
    const proposalAudit = await new AxeBuilder({ page: mp }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    check('a role with an email update has no automated WCAG A/AA violations', proposalAudit.violations.length === 0 || (console.log(JSON.stringify(proposalAudit.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) })))), false));
    check('no browser errors in the proposals fixture', fx.pageErrors.length === 0 && fresh.pageErrors.length === 0);
    await fx.context.close(); await fresh.context.close();
  }
  {
    // Dashboard home: email updates and the pipeline now open Jobs at the right role, tab and stage.
    const fx = await proposalsFixture(browser);
    const dp = fx.page;
    const box = (page, selector) => page.locator(selector).first().evaluate(el => { const c = getComputedStyle(el), r = el.getBoundingClientRect();
      return { h: Math.round(r.height), w: Math.round(r.width), radius: c.borderTopLeftRadius, border: c.borderTopWidth + ' ' + c.borderTopColor, bg: c.backgroundColor, font: c.fontSize }; });
    await dp.goto(origin + '/admin.html');
    await dp.locator('.attention-item').first().waitFor();
    check('a bare /admin opens the dashboard', await dp.locator('.insights-head h1').textContent() === 'Dashboard' && await dp.locator('.topnav [data-collection="insights"]').getAttribute('aria-current') === 'page');
    check('the top menu is Dashboard, Jobs and AI activity', (await dp.locator('.topnav button').allTextContents()).join('|') === 'Dashboard|Jobs|AI activity & usage');
    check('time ranges are 1 week, 2 weeks, 30 days and 3 months', (await dp.locator('[data-range]').allTextContents()).join('|') === '1 week|2 weeks|30 days|3 months' &&
      await dp.locator('[data-range="30"]').getAttribute('aria-pressed') === 'true');
    check('Email updates list each open proposal, newest first', await dp.locator('.attention-item').count() === 2 && (await dp.locator('.attention-item').first().textContent()).includes('Contoso Cloud') &&
      (await dp.locator('#email-updates-title').textContent()) === 'Email updates');
    check('Pipeline now lists every stage with a link', await dp.locator('.now-item').count() === 7 &&
      await dp.locator('.now-item[href="/admin?collection=jobs&stage=applied"] .now-count').textContent() === '1 Applied');
    const [attention, nowRow] = [await box(dp, '.attention-item'), await box(dp, '.now-item')];
    check('dashboard rows reuse the activity and waiting row box', attention.radius === '13px' && attention.radius === nowRow.radius && attention.border === nowRow.border && attention.bg === nowRow.bg && nowRow.h >= 44);
    console.log('dashboard row sizes at 1440', JSON.stringify({ attention, nowRow }));
    await dp.locator('[data-range="7"]').click();
    await dp.locator('#weekly-title', { hasText: 'Daily intake' }).waitFor();
    check('one week shows daily intake bars', await dp.locator('.week-chart .week').count() === 7);
    await settle(dp);
    const dashAudit = await new AxeBuilder({ page: dp }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    check('Dashboard has no automated WCAG A/AA violations', dashAudit.violations.length === 0 || (console.log(JSON.stringify(dashAudit.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) })))), false));
    await dp.locator('.attention-item').first().getByRole('link').click();
    await dp.locator('.workspace .role-header').waitFor();
    await dp.locator('[data-proposal-id="pr1"]').waitFor();
    check('an email update opens its role in Jobs with the update on top', new URL(dp.url()).searchParams.get('job') === 'ap1' &&
      await dp.locator('.jobs-tabs [data-collection="active"]').getAttribute('aria-current') === 'page' && await dp.locator('.topnav [data-collection="jobs"]').getAttribute('aria-current') === 'page');
    const tabs = await dp.locator('.jobs-tabs button').allTextContents();
    check('Jobs tabs are Active, Filtered and Archive with counts', tabs.join('|') === 'Active3|Filtered12|Archive3', tabs);
    const [tab, workspaceTab] = [await box(dp, '.jobs-tabs [aria-current="page"]'), await box(dp, '.workspace-tabs [role="tab"]')];
    check('Jobs tabs match the workspace tabs (44px, same type size)', tab.h === 44 && tab.h === workspaceTab.h && tab.font === workspaceTab.font && await dp.evaluate(() => { const n = document.querySelector('.jobs-tabs'); return n.scrollWidth <= n.clientWidth; }));
    console.log('jobs tab sizes at 1440', JSON.stringify({ tab, workspaceTab }));
    await dp.goBack();
    await dp.locator('.now-item').first().waitFor();
    await dp.locator('.now-item[href="/admin?collection=jobs&stage=applied"]').click();
    await dp.locator('#stagefilter').waitFor();
    check('a Pipeline now stage opens Active filtered to it', await dp.locator('#stagefilter').inputValue() === 'applied' && new URL(dp.url()).searchParams.get('stage') === 'applied' &&
      await dp.locator('.jobs-tabs [data-collection="active"]').getAttribute('aria-current') === 'page');
    await dp.locator('.jobs-tabs [data-collection="archive"]').click();
    await dp.waitForURL(url => new URL(url).searchParams.get('collection') === 'archive');
    await dp.locator('.topnav [data-collection="insights"]').click();
    await dp.locator('.attention-item').first().waitFor();
    check('Dashboard in the top menu returns home', new URL(dp.url()).search === '');
    await dp.setViewportSize({ width: 390, height: 844 });
    check('dashboard fits a phone without sideways scroll', await dp.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const contoso = dp.locator('.attention-item').filter({ hasText: 'Contoso Cloud' });
    const adventure = dp.locator('.attention-item').filter({ hasText: 'Adventure Works' });
    const accept = card => card.getByRole('button', { name: 'Accept', exact: true });
    const dismiss = card => card.getByRole('button', { name: 'Dismiss', exact: true });
    const decisions = () => fx.calls.filter(c => ['apply-proposal', 'dismiss-proposal'].includes(c.action));
    const dashboardUrl = dp.url();
    check('dashboard email decisions have 44px touch targets', (await accept(contoso).boundingBox()).height === 44 && (await dismiss(contoso).boundingBox()).height === 44);
    await accept(adventure).click();
    const confirmation = dp.getByRole('alertdialog');
    await confirmation.waitFor();
    check('dashboard Reviewing confirmation explains generation', (await confirmation.textContent()).includes('starts its fit page and tailored CV'));
    await confirmation.getByRole('button', { name: 'Cancel' }).click();
    assert.deepEqual(decisions(), []);
    await dp.route('**/api/admin/jobs', route => route.fulfill({ status: 503, json: { error: 'Temporary fixture failure' } }), { times: 1 });
    await dismiss(contoso).click();
    await dp.getByText('Could not dismiss the proposal', { exact: true }).first().waitFor();
    check('a failed decision keeps the update available', await accept(contoso).isEnabled() && await dismiss(contoso).isEnabled());
    await accept(contoso).press('Enter');
    await contoso.waitFor({ state: 'detached' });
    await dp.locator('.now-count', { hasText: '1 Interviewing' }).waitFor();
    check('accepting updates the pipeline and keeps the dashboard open', dp.url() === dashboardUrl && await adventure.isVisible());
    await dismiss(adventure).click();
    await adventure.waitFor({ state: 'detached' });
    assert.deepEqual(decisions(), [{ action: 'apply-proposal', id: 'pr1' }, { action: 'dismiss-proposal', id: 'pr2' }]);
    check('dismissing the last update keeps the role stage and the dashboard open', dp.url() === dashboardUrl && await dp.locator('.now-count', { hasText: '1 New' }).isVisible());
    await dp.goto(origin + '/admin.html?collection=jobs');
    await dp.locator('.jobs-tabs').waitFor();
    check('Jobs tabs fit a phone', await dp.evaluate(() => { const n = document.querySelector('.jobs-tabs'); return n.scrollWidth <= n.clientWidth && document.documentElement.scrollWidth <= innerWidth; }));
    check('no browser errors in the dashboard fixture', fx.pageErrors.length === 0);
    await fx.context.close();
  }
  check('no browser errors', errors.length === 0);
  console.log(`passed ${passed}, failed 0`);
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
