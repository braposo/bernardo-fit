// Reads a job's public pages and answers two questions: is it still open, and
// where do you apply? Read only, never signed in, never submits anything.
//
// The rule that matters: 'closed' needs clear evidence (the posting is gone, or
// says it is closed). Anything blocked, unreadable or ambiguous is
// 'inconclusive' and the job stays where it is.
import { htmlToText } from '../scripts/fetch-jd.mjs';
import { linkedInJobId } from '../public/linkedin-job-link.js';
import { safeFetch } from './safe-fetch.js';

const CLOSED_PHRASES = [
  /no longer accepting applications/i,
  /applications? (?:for this (?:job|role|position|vacancy) )?(?:are|is) (?:now )?closed/i,
  /(?:this|the) (?:job|role|position|vacancy|posting|job posting|listing) (?:is no longer (?:available|open|active|accepting)|has (?:been filled|expired|closed|been closed|been removed))/i,
  /(?:sorry, )?(?:this|that) (?:job|position|vacancy) (?:does not|doesn['’]t) exist/i,
];
const JOB_BOARDS = ['linkedin.com', 'indeed.com', 'glassdoor.com', 'glassdoor.co.uk', 'otta.com', 'welcometothejungle.com',
  'totaljobs.com', 'reed.co.uk', 'cv-library.co.uk', 'adzuna.co.uk', 'ziprecruiter.com', 'monster.co.uk', 'google.com',
  'wellfound.com', 'builtin.com', 'builtinlondon.uk', 'talent.com', 'jobgether.com', 'himalayas.app', 'remoterocketship.com'];
const ATS_HOSTS = ['greenhouse.io', 'lever.co', 'ashbyhq.com', 'workable.com', 'smartrecruiters.com', 'myworkdayjobs.com',
  'teamtailor.com', 'recruitee.com', 'personio.com', 'personio.de', 'pinpointhq.com', 'breezy.hr', 'bamboohr.com',
  'jobvite.com', 'icims.com', 'applytojob.com'];

const hostOf = value => { try { return new URL(value).hostname.toLowerCase(); } catch { return ''; } };
const onHost = (value, hosts) => { const host = hostOf(value); return hosts.some(h => host === h || host.endsWith('.' + h)); };
const json = text => { try { return JSON.parse(text); } catch { return null; } };
const plain = value => String(value || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const title = value => plain(String(value || '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' '));

const open = (reason, extra = {}) => ({ status: 'open', reason, ...extra });
const closed = (reason, extra = {}) => ({ status: 'closed', reason, ...extra });
// Closed only because nothing is at the address, which a mistyped link also does.
const missing = reason => closed(reason, { gone: true });
const unsure = (reason, extra = {}) => ({ status: 'inconclusive', reason, ...extra });
// Worth another attempt later: rate limits, outages and dropped connections.
const transient = reason => unsure(reason, { transient: true });

async function get(fetchPage, url) {
  try { return await fetchPage(url); }
  catch (error) {
    if (error.code === 'UNSAFE_URL') return { status: 0, url, body: '', refused: error.message };
    return { status: 0, url, body: '', failed: true };
  }
}

function unreadable(page) {
  if (page.refused) return unsure(page.refused);
  if (page.failed) return transient('The page did not respond');
  if (page.status === 429 || page.status === 999) return transient('The site is limiting automated requests');
  if (page.status >= 500) return transient(`The site returned an error (HTTP ${page.status})`);
  if (page.status !== 200) return unsure(`The page could not be read (HTTP ${page.status})`);
  // Ordinary pages load CAPTCHA scripts for their forms, so only the title and
  // the address say that this page is a challenge instead of the posting.
  if (/\/(?:checkpoint\/challenge|authwall)\b/i.test(page.url) ||
      /<title>[^<]*(?:sign in|log in|just a moment|security verification|authwall|access denied|captcha)/i.test(page.body))
    return unsure('The page asks for a sign-in or a human check');
  return null;
}

// ---------------------------------------------------------------- employer job systems

// A link into a known applicant tracking system, or null.
export function atsLink(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase(), parts = url.pathname.split('/').filter(Boolean);
  const safe = part => /^[A-Za-z0-9_.-]+$/.test(part || '') && part !== '..';
  if (/^(boards|job-boards)(\.eu)?\.greenhouse\.io$/.test(host) && safe(parts[0]) && parts[1] === 'jobs' && /^\d+$/.test(parts[2] || ''))
    return { system: 'greenhouse', company: parts[0], id: parts[2] };
  if (/^jobs(\.eu)?\.lever\.co$/.test(host) && safe(parts[0]) && /^[0-9a-f-]{36}$/i.test(parts[1] || ''))
    return { system: 'lever', company: parts[0], id: parts[1], eu: host.includes('.eu.') };
  if (host === 'jobs.ashbyhq.com' && parts[0] && /^[0-9a-f-]{36}$/i.test(parts[1] || ''))
    return { system: 'ashby', company: parts[0], id: parts[1] };
  return null;
}

// Asks the system itself whether a posting is still listed.
async function checkAts(link, url, fetchPage) {
  const gone = missing('The employer removed this job from its careers system');
  if (link.system === 'greenhouse') {
    const board = `https://boards-api.greenhouse.io/v1/boards/${link.company}`;
    const job = await get(fetchPage, `${board}/jobs/${link.id}`);
    if (job.status === 200 && json(job.body)?.id) return open('Listed on the employer’s careers system');
    // A 404 only means "closed" when the board itself is there to answer.
    if (job.status === 404) {
      const exists = await get(fetchPage, board);
      return exists.status === 200 ? gone : unsure('The employer’s careers board could not be found');
    }
    return unreadable(job) || unsure('The careers system gave an unexpected answer');
  }
  if (link.system === 'lever') {
    const api = `https://api${link.eu ? '.eu' : ''}.lever.co/v0/postings/${link.company}`;
    const job = await get(fetchPage, `${api}/${link.id}`);
    if (job.status === 200 && json(job.body)?.id) return open('Listed on the employer’s careers system');
    if (job.status === 404) {
      const list = await get(fetchPage, `${api}?mode=json&limit=1`);
      return list.status === 200 ? gone : unsure('The employer’s careers board could not be found');
    }
    return unreadable(job) || unsure('The careers system gave an unexpected answer');
  }
  // Ashby's public page answers 404 for a removed posting.
  const page = await get(fetchPage, url);
  if (page.status === 404 || page.status === 410) return gone;
  return unreadable(page) || (/"posting":\{/.test(page.body) ? open('Listed on the employer’s careers system')
    : unsure('The careers page did not show the job'));
}

function slugs(company) {
  const words = plain(company).split(' ').filter(Boolean);
  const trimmed = words.filter((w, i) => i === 0 || !['ltd', 'limited', 'inc', 'plc', 'llc', 'gmbh', 'group', 'uk'].includes(w));
  return [...new Set([trimmed.join(''), trimmed.join('-')])].filter(s => s.length > 1 && s.length <= 40);
}

// Looks for the same company and job title on the public job boards employers
// use. A match is a suggestion (labelled as such), never evidence of closure.
export async function findOnEmployerBoards({ company, role, location }, fetchPage) {
  const wanted = title(role);
  if (!wanted || !plain(company) || plain(company) === 'linkedin') return '';
  const boards = [
    slug => [`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`,
      data => (data?.jobs || []).map(j => ({ title: j.title, url: j.absolute_url, location: j.location?.name }))],
    slug => [`https://api.ashbyhq.com/posting-api/job-board/${slug}`,
      data => (data?.jobs || []).map(j => ({ title: j.title, url: j.applyUrl || j.jobUrl, location: j.location }))],
    slug => [`https://api.lever.co/v0/postings/${slug}?mode=json`,
      data => (Array.isArray(data) ? data : []).map(j => ({ title: j.text, url: j.applyUrl || j.hostedUrl, location: j.categories?.location }))],
    slug => [`https://apply.workable.com/api/v1/widget/accounts/${slug}`,
      data => (data?.jobs || []).map(j => ({ title: j.title, url: j.application_url || j.url, location: [j.city, j.country].filter(Boolean).join(', ') }))],
  ];
  const place = plain(location).split(' ')[0];
  for (const slug of slugs(company)) {
    for (const board of boards) {
      const [url, read] = board(slug);
      const response = await get(fetchPage, url);
      if (response.status !== 200) continue;
      let matches = read(json(response.body)).filter(j => title(j.title) === wanted && j.url);
      if (matches.length > 1 && place) matches = matches.filter(j => plain(j.location).includes(place));
      // Two openings with the same title and nothing to tell them apart: do not guess.
      if (matches.length === 1) {
        try { if (new URL(matches[0].url).protocol === 'https:') return matches[0].url; } catch { /* not a link */ }
      }
    }
  }
  return '';
}

// ---------------------------------------------------------------- web pages

function jobPosting(html) {
  for (const match of String(html).matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    const data = json(match[1].trim());
    const items = [data, ...(Array.isArray(data) ? data : []), ...(data?.['@graph'] || [])];
    const found = items.find(item => item && [].concat(item['@type']).includes('JobPosting'));
    if (found) return found;
  }
  return null;
}

function applyLink(html, base) {
  const links = [];
  for (const match of String(html).matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = match[1].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!href || href.startsWith('#')) continue;
    let url;
    try { url = new URL(href.replace(/&amp;/g, '&'), base); } catch { continue; }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
    const label = htmlToText(match[2]) + ' ' + (match[1].match(/\baria-label\s*=\s*["']([^"']+)["']/i)?.[1] || '');
    if (/^\s*(?:apply(?:\s+(?:now|here|online|for (?:this )?(?:job|role|position)|on company (?:web)?site))?|i['’]m interested)\b/i.test(label))
      links.push(url.href);
  }
  return links.find(href => onHost(href, ATS_HOSTS)) || links.find(href => !onHost(href, JOB_BOARDS)) || '';
}

const visibleText = html => htmlToText(String(html).replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, ' '));
const narrowPath = value => { try { return new URL(value).pathname.split('/').filter(Boolean).length; } catch { return 0; } };

async function checkPage(url, fetchPage, now) {
  const page = await get(fetchPage, url);
  if (page.status === 404 || page.status === 410) return missing(`The page no longer exists (HTTP ${page.status})`);
  if (/[?&]error=true\b/.test(page.url) && onHost(page.url, ['greenhouse.io']))
    return missing('The employer removed this job from its careers system');
  const problem = unreadable(page);
  if (problem) return problem;
  const posting = jobPosting(page.body);
  const phrase = CLOSED_PHRASES.find(pattern => pattern.test(visibleText(page.body)));
  if (phrase) return closed(`The page says: “${visibleText(page.body).match(phrase)[0]}”`);
  if (narrowPath(page.url) === 0 && narrowPath(url) > 0)
    return unsure('The link now goes to the site’s home page');
  if (posting?.validThrough && Date.parse(posting.validThrough) < now.getTime())
    return unsure('The posting’s closing date has passed, but the page is still up');
  const apply = applyLink(page.body, page.url);
  const form = /<input\b[^>]*type=["']file["']/i.test(page.body);
  if (!posting && !apply && !form) return unsure('The page could not be recognised as an open job');
  const own = !onHost(page.url, JOB_BOARDS);
  return open('The page is up and takes applications', { applicationUrl: apply || (own && (form || posting) ? page.url : '') });
}

// ---------------------------------------------------------------- LinkedIn

async function checkLinkedIn(id, fetchPage) {
  const view = `https://www.linkedin.com/jobs/view/${id}`;
  const page = await get(fetchPage, `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${id}`);
  if (page.status === 404 || page.status === 410) {
    // Confirm on the public page before treating a missing answer as removal.
    const confirm = await get(fetchPage, view);
    return confirm.status === 404 || confirm.status === 410 ? missing('LinkedIn has removed this posting')
      : unsure('LinkedIn did not return the posting');
  }
  const problem = unreadable(page);
  if (problem) return problem;
  if (/closed-job__flavor|no longer accepting applications/i.test(page.body)) return closed('LinkedIn says it is no longer accepting applications');
  if (/public_jobs_apply-link-onsite/.test(page.body)) return open('Applications are taken on LinkedIn', { apply: 'linkedin', applicationUrl: view });
  if (/public_jobs_apply-link-offsite/.test(page.body)) return open('LinkedIn is still accepting applications', { apply: 'external' });
  return unsure('LinkedIn did not show whether applications are open');
}

// ---------------------------------------------------------------- the check

// job: { sourceUrl, sourceUrlSource, company, role, location, jobDescription, applicationUrl,
//        applicationUrlSource, linkCheck }
// Returns { status, reason, transient?, apply: 'external'|'linkedin'|'unresolved',
//           applicationUrl, urlSource: ''|'listing'|'matched'|'manual' }.
export async function checkJobLink(job, { fetchPage = safeFetch, now = new Date() } = {}) {
  const sourceUrl = String(job.sourceUrl || '').trim();
  const manual = job.applicationUrlSource === 'manual' ? String(job.applicationUrl || '') : '';
  const linkedIn = linkedInJobId(sourceUrl) && onHost(sourceUrl, ['linkedin.com']) ? linkedInJobId(sourceUrl) : '';

  let listing;
  if (linkedIn) listing = await checkLinkedIn(linkedIn, fetchPage);
  else if (!sourceUrl) listing = unsure('No listing link is saved for this role');
  else if (atsLink(sourceUrl)) listing = { ...await checkAts(atsLink(sourceUrl), sourceUrl, fetchPage), applicationUrl: sourceUrl };
  else listing = await checkPage(sourceUrl, fetchPage, now);
  // A listing link typed by hand that has never answered may be a typo.
  if (listing.gone && job.sourceUrlSource === 'manual' && !job.linkCheck?.seenOpen)
    listing = unsure(`The listing link you saved is not working. ${listing.reason}`);

  let applicationUrl = manual || listing.applicationUrl || '';
  let urlSource = manual ? 'manual' : applicationUrl ? 'listing' : '';
  if (!applicationUrl && listing.status !== 'closed') {
    // A careers link written into the description came from the posting itself.
    const written = [...String(job.jobDescription || '').matchAll(/https:\/\/[^\s<>()"'\]]+/g)]
      .map(m => m[0].replace(/[.,;:]+$/, '')).find(atsLink);
    applicationUrl = written || await findOnEmployerBoards(job, fetchPage);
    if (applicationUrl) urlSource = written ? 'listing' : 'matched';
  }

  let result = listing;
  // The employer's own application page overrules a job board copy of it. Only a
  // link read from the listing itself can close a role, and only on evidence
  // about the job: the employer's system removed it, or the page says it is
  // closed. Anything typed by hand, taken from the description or matched by
  // title is reported and the role stays where it is.
  if (result.status !== 'closed' && applicationUrl && applicationUrl !== sourceUrl && urlSource !== 'matched'
      && result.apply !== 'linkedin' && !onHost(applicationUrl, ['linkedin.com'])) {
    const ats = atsLink(applicationUrl);
    const target = ats ? await checkAts(ats, applicationUrl, fetchPage) : await checkPage(applicationUrl, fetchPage, now);
    const fromListing = !manual && applicationUrl === listing.applicationUrl;
    if (target.status === 'closed' && fromListing && (ats || !target.gone)) result = closed(`Application page: ${target.reason}`);
    else if (target.status === 'closed') {
      const name = manual ? 'The application page you saved' : fromListing ? 'The apply link on the listing' : 'The application link in the description';
      const problem = target.gone ? 'is not working' : 'says it is closed';
      result = { ...result, reason: `${name} ${problem}. ${result.reason}` };
    } else if (target.status === 'open' && result.status === 'inconclusive') result = open(target.reason);
  }

  return {
    status: result.status,
    reason: result.reason,
    listingOpen: listing.status === 'open',
    ...(result.transient ? { transient: true } : {}),
    apply: listing.apply === 'linkedin' && !manual ? 'linkedin' : applicationUrl ? 'external' : 'unresolved',
    applicationUrl,
    urlSource,
  };
}
