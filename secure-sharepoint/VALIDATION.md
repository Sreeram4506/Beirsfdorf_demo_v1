# Pilot validation

- Base repository commit: 5d25136f1ae8455d041c08c242d7498eee6c4952.
- Node.js 24, 13/13 automated tests passed, production bundle built successfully.
- A headless Chromium browser tested the actual fictional-mode URL. Verified search and cited source panel; clinical and marketing demo identities returned different allowed fictional records; role change and clear removed previous results; empty results showed a cautious message; mobile 390 px had no horizontal overflow; no JavaScript errors, no external network requests, and no localStorage entries observed in demo mode.
- HTTP tests verified no-store and restrictive CSP; POST returned 405, upload/source/private configuration paths returned 404.
- Mocked Graph tests verified the Microsoft search endpoint, delegated token header, no cookie forwarding, scoped KQL, out-of-scope links rejected and deduplicated, 401/403 errors, throttling, safe excerpts, and structured list item title handling. These mocks do not validate Microsoft's live authorization enforcement.
- Actual Microsoft login, SharePoint indexing, real access-control trimming, consent, sensitivity-label handling, and network/data-residency checks remain to be verified with company IT using a synthetic test site.
- Original app and deployment unchanged. No real customer records accessed or copied.
