// Job link checks: what counts as closed, what stays put, which roles are
// touched, and which addresses may be requested. No network.
import { checkJobLink } from "../lib/link-check.js";
import { executeLinkCheck, eligibleLinkCheckIds } from "../lib/link-check-work.js";
import { updateJobFromBody } from "../lib/job-update.js";
import { isPublicAddress, publicHttpUrl, guardedLookup, safeFetch } from "../lib/safe-fetch.js";
import { applySampleMode, SAMPLE_SECRET } from "../lib/sample-mode.js";
import { sampleFetch, SAMPLE_JOBS } from "../lib/sample-data.js";
import { getJob, saveJob, updateJob } from "../lib/store.js";

let pass = 0, fail = 0;
const check = (n, c, e) => { if (c) { pass++; console.log("  ok   " + n); } else { fail++; console.log("  FAIL " + n + (e !== undefined ? " -> " + JSON.stringify(e) : "")); } };

const pages = map => async url => ({ url, body: "", status: 404, ...map[url] });
const ok = body => ({ status: 200, body });
const posting = 'https://jobs.example.com/role';
const run = (map, job = {}) => checkJobLink({ sourceUrl: posting, company: "", role: "Manager", ...job }, { fetchPage: pages(map) });

console.log("\n--- only clear evidence closes a posting ---");
check("a removed page is closed", (await run({})).status === "closed");
check("a page saying it is filled is closed", (await run({ [posting]: ok("<p>This position has been filled.</p>") })).status === "closed");
for (const [name, page] of [["refused", { status: 403 }], ["rate limited", { status: 429 }], ["broken", { status: 500 }],
  ["sign-in wall", ok("<title>Sign in</title>")], ["unrecognised", ok("<p>Hello</p>")]])
  check(name + " is inconclusive", (await run({ [posting]: page })).status === "inconclusive");
check("closed wording inside a script is ignored",
  (await run({ [posting]: ok('<script>"This job has been filled."</script><a href="/apply">Apply now</a>'), "https://jobs.example.com/apply": ok('<input type="file">') })).status === "open");
const apply = "https://jobs.example.com/apply", withApply = ok('<a href="/apply">Apply now</a>');
const broken = await run({ [posting]: withApply });
check("a broken apply link on a live listing is reported, not closed", broken.status === "open" && /apply link on the listing is not working/.test(broken.reason), broken);
check("an application page that says it is filled closes the role",
  (await run({ [posting]: withApply, [apply]: ok("<p>This position has been filled.</p>") })).status === "closed");
check("a CAPTCHA script on the application form is not a challenge page",
  (await run({ [posting]: ok('<script src="https://www.google.com/recaptcha/api.js"></script><input type="file">') })).status === "open");
const failing = await checkJobLink({ sourceUrl: posting }, { fetchPage: async () => { throw new Error("socket"); } });
check("a dropped connection is inconclusive and worth retrying", failing.status === "inconclusive" && failing.transient === true);
const gh = "https://job-boards.greenhouse.io/acme/jobs/7", api = "https://boards-api.greenhouse.io/v1/boards/acme";
check("a job missing from a live careers board is closed", (await run({ [api]: ok("{}") }, { sourceUrl: gh })).status === "closed");
check("a missing careers board is not evidence", (await run({}, { sourceUrl: gh })).status === "inconclusive");

console.log("\n--- LinkedIn, signed out ---");
const li = "https://www.linkedin.com/jobs/view/3000000123", guest = "https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/3000000123";
const easy = await run({ [guest]: ok('<a data-x="public_jobs_apply-link-onsite">') }, { sourceUrl: li });
check("an on-LinkedIn application keeps the LinkedIn link", easy.status === "open" && easy.apply === "linkedin" && easy.applicationUrl === li);
const offsite = await run({ [guest]: ok('<a data-x="public_jobs_apply-link-offsite">') }, { sourceUrl: li });
check("a hidden external link is left unresolved", offsite.status === "open" && offsite.apply === "unresolved" && offsite.applicationUrl === "");
check("a removed posting needs both pages gone", (await run({}, { sourceUrl: li })).status === "closed" &&
  (await run({ [li]: ok("page") }, { sourceUrl: li })).status === "inconclusive");

console.log("\n--- employer board matches ---");
const board = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
const listed = jobs => ({ [guest]: ok('<a data-x="public_jobs_apply-link-offsite">'), [board]: ok(JSON.stringify({ jobs })) });
const one = { title: "Manager", absolute_url: "https://acme.example/apply" };
const matched = await run(listed([one]), { sourceUrl: li, company: "Acme Ltd" });
check("a single title match is offered and labelled", matched.applicationUrl === one.absolute_url && matched.urlSource === "matched", matched);
check("two identical titles are not guessed between", (await run(listed([one, one]), { sourceUrl: li, company: "Acme" })).applicationUrl === "");
const manual = await run(listed([one]), { sourceUrl: li, company: "Acme", applicationUrl: "https://mine.example/x", applicationUrlSource: "manual" });
check("a pasted link wins", manual.applicationUrl === "https://mine.example/x" && manual.urlSource === "manual");

console.log("\n--- a mistyped link never expires a role ---");
const typed = "https://mine.example.com/typo", pasted = { applicationUrl: typed, applicationUrlSource: "manual" };
for (const [name, listingPage, wanted] of [["blocked listing", { status: 403 }, "inconclusive"], ["open listing", withApply, "open"]]) {
  const out = await run({ [posting]: listingPage, [apply]: ok('<input type="file">') }, pasted);
  check(name + " with a dead pasted link stays " + wanted, out.status === wanted && /application page you saved is not working/.test(out.reason) && out.applicationUrl === typed, out);
}
const otherClosed = await run({ [posting]: { status: 403 }, [typed]: ok("<p>This position has been filled.</p>") }, pasted);
check("a pasted link to a closed page does not close the role", otherClosed.status === "inconclusive", otherClosed);
check("a pasted careers-system link with a wrong number does not close the role",
  (await run({ [posting]: { status: 403 }, [api]: ok("{}") }, { applicationUrl: gh, applicationUrlSource: "manual" })).status === "inconclusive");
check("a dead link written in the description does not close the role",
  (await run({ [posting]: { status: 403 }, [api]: ok("{}") }, { jobDescription: "Apply at " + gh })).status === "inconclusive");
const guess = await run({ ...listed([one]), [one.absolute_url]: { status: 404 } }, { sourceUrl: li, company: "Acme" });
check("a dead title match does not close the role", guess.status === "open" && guess.urlSource === "matched", guess);
for (const source of [posting, gh, li]) {
  const out = await run({ [api]: ok("{}") }, { sourceUrl: source, sourceUrlSource: "manual" });
  check("a typed listing link that never worked is reported: " + source, out.status === "inconclusive" && /listing link you saved is not working/.test(out.reason) && out.applicationUrl === "", out);
}
check("a typed listing that says it is filled is closed",
  (await run({ [posting]: ok("<p>This position has been filled.</p>") }, { sourceUrlSource: "manual" })).status === "closed");
check("a typed listing that worked before and was removed is closed",
  (await run({}, { sourceUrlSource: "manual", linkCheck: { seenOpen: true } })).status === "closed");

await saveJob({ id: "typo", company: "Typo", role: "R", stage: "new", sourceUrl: posting });
await updateJobFromBody("typo", { applicationUrl: typed });
await executeLinkCheck("typo", { fetchPage: pages({ [posting]: { status: 403 } }) });
let typo = await getJob("typo");
check("the reported case keeps the role in place", typo.stage === "new" && !typo.archived && typo.linkCheck.status === "inconclusive", typo.stage);
await updateJobFromBody("typo", { sourceUrl: typed + "-listing", applicationUrl: "" });
await executeLinkCheck("typo", { fetchPage: pages({}) });
typo = await getJob("typo");
check("editing the listing link marks it as typed, and a dead one keeps the role", typo.sourceUrlSource === "manual" && typo.stage === "new" && !typo.archived, typo);
await updateJobFromBody("typo", { sourceUrl: posting });
await executeLinkCheck("typo", { fetchPage: pages({ [posting]: ok('<input type="file">') }) });
await executeLinkCheck("typo", { fetchPage: pages({}) });
check("once the typed listing has answered, its removal expires the role", (await getJob("typo")).stage === "expired");

console.log("\n--- which roles change ---");
const ids = [];
for (const job of SAMPLE_JOBS.filter(j => !j.id.startsWith("sample-live"))) { await saveJob({ ...job, archived: false }); ids.push(job.id); }
const eligible = await eligibleLinkCheckIds();
check("applied and interviewing roles are not selected", !eligible.includes("sample-applied") && !eligible.includes("sample-interview") && eligible.includes("sample-open"));
for (const id of ids) await executeLinkCheck(id, { fetchPage: sampleFetch });
const at = async id => getJob("sample-" + id);
for (const id of ["closed", "filled", "liclosed"]) {
  const job = await at(id);
  check(id + " moves to Expired and is archived", job.stage === "expired" && job.archived === true && !!job.jobDescription, job.stage);
}
for (const [id, stage] of [["blocked", "new"], ["open", "new"], ["applied", "applied"], ["interview", "interviewing"]]) {
  const job = await at(id);
  check(id + " stays where it is", job.stage === stage && !job.archived);
}
check("an applied role records nothing", !(await at("applied")).linkCheck);
check("the offsite sample finds the employer page", (await at("offsite")).applicationUrl === "https://example.com/sample/northwind-apply");

await updateJob("sample-closed", { stage: "new", archived: false, closed: false });
await executeLinkCheck("sample-closed", { fetchPage: sampleFetch });
check("a restored role is not expired again", (await at("closed")).stage === "new");

const moved = async () => { await updateJob("sample-open", { stage: "applied" }); return { status: "closed", reason: "gone", apply: "unresolved", applicationUrl: "", urlSource: "" }; };
await executeLinkCheck("sample-open", { check: moved });
check("a role that moved on during the check is left alone", (await at("open")).stage === "applied" && !(await at("open")).archived);

let threw = false;
await executeLinkCheck("sample-blocked", { retryTransient: true, check: async () => ({ status: "inconclusive", reason: "limited", transient: true }) }).catch(() => { threw = true; });
check("a temporary failure is handed back to the worker to retry", threw);

console.log("\n--- only public web addresses ---");
for (const address of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "192.168.1.1", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "2002:7f00:1::"])
  check("private address refused: " + address, !isPublicAddress(address));
check("public addresses allowed", isPublicAddress("8.8.8.8") && isPublicAddress("2606:4700::1111"));
for (const url of ["file:///etc/passwd", "ftp://example.com", "http://localhost", "http://[::1]/", "http://2130706433/", "http://user:pw@example.com", "http://example.com:8080", "http://service.internal", "not a url"]) {
  let refused = false;
  try { publicHttpUrl(url); } catch (error) { refused = error.code === "UNSAFE_URL"; }
  check("refused: " + url, refused);
}
const privateDns = (host, options, done) => done(null, [{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }]);
const lookupError = await new Promise(resolve => guardedLookup(privateDns)("x.example", {}, resolve));
check("a name resolving to any private address is refused", lookupError?.code === "UNSAFE_URL");
const rebound = await safeFetch("http://rebind.example.com", { resolve: privateDns }).then(() => null, error => error);
check("the connection itself uses the checked lookup", rebound?.code === "UNSAFE_URL", rebound?.message);

console.log("\n--- sample previews cannot reach real records ---");
const env = { VERCEL_ENV: "preview", SANITY_WRITE_TOKEN: "x", SANITY_PROJECT_ID: "x", TRIGGER_SECRET_KEY: "x", EMAIL_ROUTINE_SECRET: "x", ADMIN_SECRET: "real", KV_NAMESPACE: "prod", ANTHROPIC_API_KEY: "x" };
check("a preview without its own content storage is sample mode", applySampleMode(env) === true);
check("content and worker credentials are removed", !env.SANITY_WRITE_TOKEN && !env.SANITY_PROJECT_ID && !env.TRIGGER_SECRET_KEY && !env.EMAIL_ROUTINE_SECRET);
check("records use a separate namespace and passcode", env.KV_NAMESPACE === "preview-sample-links" && env.ADMIN_SECRET === SAMPLE_SECRET);
for (const other of [{ VERCEL_ENV: "production" }, {}, { VERCEL_ENV: "preview", SANITY_CONTENT_ENABLED: "1" }])
  check("never applies to " + JSON.stringify(other), applySampleMode({ ...other, ADMIN_SECRET: "real" }) === false);

console.log("\npassed " + pass + ", failed " + fail);
process.exit(fail ? 1 : 0);
