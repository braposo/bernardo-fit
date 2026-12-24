# Job link checks

Roles at **New** or **Reviewing** are checked to see whether the posting is still open and where you apply. Applied, interviewing, offer and dropped roles are never checked.

## When it runs

- Daily at 07:30 London, by `job-link-check-schedule` on the Trigger.dev Production worker. It starts only after a Production deploy.
- **Check now** on a role, or **Check job links** for every New and Reviewing role shown in the admin.

## Results

| Result | What happens |
| --- | --- |
| Closed | The role moves to Expired and is archived. Nothing is deleted. |
| Open | The role stays. The application link is saved. |
| Couldn’t confirm | The role stays. A link found earlier is kept. |

Closed needs clear evidence: the listing is gone (404 or 410), the employer's careers system no longer lists it, or the page says it is closed. Blocked pages, sign-in walls, rate limits, outages, redirects to a home page and passed closing dates are all inconclusive. A role you restore after a check expired it is not expired again.

## Links that may be mistyped

- A pasted application link, a link written in the description and a title match never expire a role. A dead or closed one is reported and the role stays.
- An apply link read from the listing can expire a role when the employer's careers system has removed the job or the page says it is closed. A plain 404 is reported as not working.
- A listing link typed or pasted by hand is reported as not working when it has never answered. Once it has answered, its removal expires the role. A page there that says it is closed also expires it.

## Finding the application page

- Greenhouse, Lever and Ashby postings are asked about through their public APIs.
- Other pages: the apply link or upload form on the page.
- LinkedIn is read signed out. It says whether applications are taken on LinkedIn or elsewhere, but not where. For external ones, the check looks for a careers link in the description, then for the same company and job title on public Greenhouse, Ashby, Lever and Workable boards. A board match is labelled as matched and never used to expire a role.
- A link you paste under **Role details → Application page URL** always wins.

Closed wording and the list of job boards are constants in `lib/link-check.js`. They describe how third-party sites behave, so they are code rather than Sanity settings.

## Safety

`lib/safe-fetch.js` requests only public http(s) addresses on the standard ports, checks every redirect, and connects to the address it checked. Checks only read. They never sign in or submit anything. The endpoint uses the admin secret.

## Testing on a preview

A Vercel preview without `SANITY_CONTENT_ENABLED=1` runs in **sample mode** (`lib/sample-mode.js`): content, Trigger.dev and search credentials are removed at start-up, records are invented and kept under their own Redis prefix (or in memory), and the admin passcode is `sample`. **Reset sample data** restores the starting state. Without Redis, each server instance holds its own copy, so a reload can show the starting state again.

The letter page has a fixed header there, because the published identity is not readable. Its response headers `X-Sample-Claude-Key` (`set` or `missing`) and `X-Sample-Storage` (`shared` or `per-instance`) say what the preview has, without any value.
