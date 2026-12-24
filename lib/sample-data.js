// Synthetic roles for a sample preview (lib/sample-mode.js). Companies and their
// pages are invented and answered from fixtures here; the two "Live" roles point
// at real public postings so the check can be tried against the real thing.
import { hasKV, kv } from './kv.js';
import { safeFetch } from './safe-fetch.js';
import { getJob, saveJob } from './store.js';
import { sampleMode } from './sample-mode.js';

const page = body => ({ status: 200, body });
const gone = { status: 404, body: '' };
const open = url => page(`<title>Sample role</title><h1>Sample role</h1><a href="${url}">Apply now</a>`);
const linkedIn = id => `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${id}`;
const view = id => `https://www.linkedin.com/jobs/view/${id}`;
const sample = name => `https://example.com/sample/${name}`;

const FIXTURES = {
  [sample('open')]: open(sample('open-apply')),
  [sample('open-apply')]: page('<title>Apply</title><form><input type="file"></form>'),
  [sample('closed')]: gone,
  [sample('filled')]: page('<title>Role</title><p>Sorry, this position has been filled.</p>'),
  [sample('blocked')]: { status: 403, body: '' },
  [sample('applied')]: gone,
  [sample('interviewing')]: gone,
  [linkedIn('9000000001')]: page('<a data-tracking-control-name="public_jobs_apply-link-offsite_x">Apply</a>'),
  'https://boards-api.greenhouse.io/v1/boards/northwindsample/jobs': page(JSON.stringify({ jobs: [
    { title: 'Engineering Manager, Platform', absolute_url: sample('northwind-apply'), location: { name: 'London' } }] })),
  [linkedIn('9000000002')]: page('<button data-tracking-control-name="public_jobs_apply-link-onsite">Easy Apply</button>'),
  [linkedIn('9000000003')]: page('<figure class="closed-job__flavor--closed">No longer accepting applications</figure>'),
};

export async function sampleFetch(url) {
  const fixture = FIXTURES[url];
  if (fixture) return { url, ...fixture };
  // Invented companies have no careers boards anywhere.
  if (/sample/i.test(new URL(url).pathname)) return { url, ...gone };
  return safeFetch(url);
}

const description = (company, role) => `${company} is hiring an ${role}. You will lead a team of six engineers building the platform other product teams rely on, work closely with design and product, coach senior engineers, and improve how the team ships. We care about design systems, developer experience and using AI tools well. This is an invented posting for testing.`;

export const SAMPLE_JOBS = [
  ['open', 'Open posting', 'Engineering Manager', 'new', sample('open')],
  ['closed', 'Removed posting', 'Head of Engineering', 'new', sample('closed')],
  ['filled', 'Filled posting', 'Engineering Manager', 'reviewing', sample('filled')],
  ['blocked', 'Blocked page (inconclusive)', 'Engineering Manager', 'new', sample('blocked')],
  ['offsite', 'Northwind Sample', 'Engineering Manager, Platform', 'reviewing', view('9000000001')],
  ['easyapply', 'LinkedIn Easy Apply Sample', 'Engineering Lead', 'new', view('9000000002')],
  ['liclosed', 'LinkedIn Closed Sample', 'Engineering Manager', 'new', view('9000000003')],
  ['applied', 'Applied Sample (never checked)', 'Engineering Manager', 'applied', sample('applied')],
  ['interview', 'Interviewing Sample (never checked)', 'Director of Engineering', 'interviewing', sample('interviewing')],
  ['live-gone', 'GitLab', 'Live check of a removed Greenhouse job', 'new', 'https://job-boards.greenhouse.io/gitlab/jobs/1'],
  ['live-linkedin', 'LinkedIn', 'Live check of a removed LinkedIn posting', 'new', view('3000000001')],
].map(([key, company, role, stage, sourceUrl], index) => ({
  id: `sample-${key}`, company, role, stage, sourceUrl, source: 'Sample data', location: 'London', locationMode: 'Hybrid',
  jobDescription: description(company, role), externalId: `sample-${key}`,
  receivedAt: new Date(Date.UTC(2026, 11, 20, 12, 0) - index * 3_600_000).toISOString(),
}));

// Restores every field a test run can change.
const PRISTINE = { archived: false, closed: false, applicationUrl: '', applicationUrlSource: '', sourceUrlSource: '', linkCheck: null, linkRun: null,
  coverLetterId: '', coverLetterAt: '', coverLetterModel: '', coverLetterSalutation: '', coverLetterWords: 0,
  coverLetterVersionCount: 0, coverRun: null, notes: '' };

export async function ensureSampleData({ reset = false } = {}) {
  if (!sampleMode) return;
  if (!reset && await getJob(SAMPLE_JOBS[0].id)) return;
  for (const job of SAMPLE_JOBS) await saveJob({ ...PRISTINE, ...job });
  if (hasKV) await (await kv()).set('sample:seeded', new Date().toISOString());
}
