// Job link checks: what counts as closed, what stays put, which roles are
// touched, and which addresses may be requested. No network.
import { checkJobLink } from "../lib/link-check.js";
import { executeLinkCheck, eligibleLinkCheckIds } from "../lib/link-check-work.js";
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
check("an application page that is gone closes the role", (await run({ [posting]: ok('<a href="/apply">Apply now</a>') })).status === "closed");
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
