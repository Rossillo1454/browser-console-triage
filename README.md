### TL;DR

- Register browser listeners before navigation so early console messages, page exceptions and request outcomes can enter the observation window.
- Keep HTTP error responses separate from requests that fail to obtain an HTTP response.
- Store bounded event metadata and message fingerprints while omitting raw messages, stacks, arguments, headers and bodies.
- Reproduce the four diagnostic classes with original local fixtures before configuring the unverified authenticated cloud path.

A page can display a heading while a dependent request fails or a delayed script throws. A navigation status alone does not describe those failures, and a single undifferentiated error counter makes the next debugging step unclear.

This tool records four browser-level event classes for a small explicit URL list. Its output identifies the observation window and the event category without keeping complete log messages by default. The committed example contains deliberate fictional failures.

The optional connection uses [Nstdata Cloud Browser](https://docs.nstdata.io/docs/cloud-browser/browser-automation/overview). Browser event listeners, event limits, redaction policy and report generation are local Playwright code. The published example was executed in local Chromium against an original loopback server.

## Start with the bounded diagnostic example

The local example intentionally creates a console error, an uncaught page exception, an HTTP 503 response and a transport failure.

Use Node.js 22.12 or later and install the locked dependency:

```bash
npm ci
```

The project pins `playwright-core` 1.62.1. Installation, tests and the original browser demo were executed. Session lifecycle requests were also exercised over real local HTTP with fictional responses; no production service key was used.

The successful local run selected an existing Chromium executable with `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. A fresh browser download was not executed during verification. To install the browser expected by the dependency, use:

```bash
npx playwright-core install chromium
```

Alternatively, export the path of a compatible existing Chromium executable. Open [report.md](examples/demo/report.md) and [report.json](examples/demo/report.json) to inspect the committed result before running anything.

```bash
node run.mjs demo --out runs/demo
```

The observed browser produced three `console_error` events, one `page_error`, one `http_error` and one `request_failed`, with no dropped events or review pages. Browser-generated console diagnostics can vary between builds, so the test requires each intended event class rather than a universal exact console count.

## Define what each event class means

The event type preserves the layer where the browser observed the problem.

`console_error` records an error-level console message. `page_error` records an uncaught page exception. `http_error` records an observed response with a status of 400 or greater. `request_failed` records a request failure event such as a connection failure.

Playwright's [request lifecycle reference](https://playwright.dev/docs/api/class-request) makes the important distinction: an HTTP error response is still a response, and does not by itself produce `requestfailed`. The fixture uses a server route that closes its socket to exercise a genuine transport failure separately from the 503 route.

Several categories can describe related symptoms. A failed fetch may also cause an error-level browser message, while application code can report its own console error for the same incident. The report is an event inventory, not a count of independent root causes.

## Observe a deliberate time window

The tool attaches its listeners before calling `goto()` and detaches them before closing the page context.

[config.json](config.json) names one to five distinct URLs, a readiness selector, an additional observation interval and an event cap. Source URLs reject embedded credentials, query strings and fragments. Use authorized final URLs that fit that scope.

After the document starts, the collector waits for the first readiness match to become visible and then observes for `settle_ms`. The configured interval is bounded from zero to 2000 milliseconds; the event cap is between one and 200 per page.

Choose a readiness selector that represents the workflow state you mean to observe. The default body selector is only an example starting point. Events that occur after the observation window are not included. A later interaction can trigger different failures.

The [Page event API](https://playwright.dev/docs/api/class-page#page-event-console) describes the listeners used by this project. Each target is loaded in a fresh context. A navigation or readiness problem leaves the page marked `needs_review`, with whatever event evidence was observed before cleanup.

## Retain useful metadata without a raw log dump

The stored event records deliberately omit the message contents and other large diagnostic payloads.

Console and page errors include a SHA-256 fingerprint of their message and its character count. Console records also retain the argument count and a sanitized source location. Page-error names are limited to recognized built-in categories, with other names grouped as `OtherError`.

A fingerprint lets equal message strings be grouped without publishing the original string. It is not readable evidence of the error, an authenticity signature or a complete anonymization method. Use an authorized local debugging session when you need to inspect the original message.

HTTP and transport records keep the URL origin and path while dropping credentials, query strings and fragments. Non-HTTP source locations produce no saved URL. Paths and source page addresses can still contain identifying information, so review reports before sharing them.

The tool does not save console argument values, error stacks, request or response headers, response bodies, cookies or browser storage. These omissions reduce the data retained by this specific report; they do not make arbitrary production pages suitable for public diagnostics.

## Review the original fixture and report bounds

The demo serves only original fictional HTML and controlled failure routes on a temporary loopback origin.

[fixtures/index.html](fixtures/index.html) emits the application console message, schedules the exception and sends two sample requests. The 503 route returns an HTTP response. The transport route closes the connection. Query values in the fixture are explicitly fictional and are absent from the generated report.

The browser waits for the fixture's completion marker before its short settling interval. Requests are restricted to the local origin, and the context, browser and server close afterward. Saved source addresses refer to that temporary server and are not permanent public links.

When an event cap is reached, further events increase `dropped_events` instead of expanding the report indefinitely. A nonzero dropped count means the retained event list is partial, even when the page reached the readiness selector.

## Connect an optional remote observation

The remote path needs a service key, suitable session access and an approved target configuration.

Authenticated Cloud Browser execution has not been run for this article. Copy [.env.example](.env.example) to a local `.env`, fill in your own `NSTDATA_API_KEY`, and configure a team only if it applies to your key. Keep the populated file out of GitHub.

The following command reaches the live service and can incur browser and proxy usage. It remains unverified with valid credentials; start with one approved page:

```bash
node --env-file=.env run.mjs cloud --config config.json --out runs/cloud-001
```

The helper creates a session once after recording a request ID, waits for readiness and requests temporary CDP credentials. The service API key and the temporary browser connection header have separate roles. Neither is written to the event report.

Cleanup closes the Playwright connection, requests session deletion and confirms `ended`. A disconnected client alone does not establish session termination. If creation or termination remains uncertain, inspect the retained request or session identifier before another attempt.

## Use categories to choose the next investigation

The report helps select a debugging surface, while the application owner determines which events matter.

An HTTP error points toward a response and endpoint investigation. A transport failure indicates the browser did not obtain a normal response. A page exception needs script-level review. A console error may come from application logging or a browser diagnostic and should be interpreted in context.

```bash
npm test
```

Tests exercise redaction, bounded events, listener detachment, separate response/failure handling, actual local Chromium and an original HTTP lifecycle service. A normal cloud run returns `2` for retained events, dropped events or review pages with confirmed cleanup, `0` for a clean observed window with confirmed cleanup, and `1` for setup or cleanup failure. The intentional demo returns `0` on its expected workflow.

## FAQ

**Q: Does an HTTP 503 also count as a transport failure?**

Not by itself. A valid 503 response is recorded as `http_error`; a transport failure uses the separate browser event.

**Q: Can I recover a message from its fingerprint?**

The report does not provide the original message. Use an authorized debugging session to read the original evidence when needed.

**Q: Does an empty report prove the page has no errors?**

No. It describes a bounded observation window and selected event classes, not every future interaction or browser condition.

**Q: Are all sensitive values removed automatically?**

No. Raw payloads are omitted and URL components are reduced, but paths and contextual metadata still need review before publication.

**Q: Does the local demo contact the cloud service?**

No. It uses an original loopback fixture and local Chromium. The cloud command is a separate, credentialed path.

**Q: Why retain dropped-event counts?**

A cap without a dropped count could make a partial event list appear complete. The count preserves that limit for the reviewer.
