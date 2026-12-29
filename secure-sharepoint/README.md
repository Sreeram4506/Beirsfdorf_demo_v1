# Repoans — confidential SharePoint edition (pilot)

This separate edition is based on Repoans' existing evidence-first workflow. It is a **search-only pilot**, not a production security certification and not connected to any customer tenant. The original upload/MongoDB/OpenAI application and deployment are unchanged.

## Run the fictional demo

Node.js 24 or later. From this directory:

```sh
npm ci
npm test
npm run build
npm start
```

Open http://127.0.0.1:4182/. The demo is clearly labeled FICTIONAL DEMO. Search "hydration claims," then change from Clinical scientist to Marketing reviewer and repeat. The marketing identity sees fewer fictional documents. Clearing or changing identity removes the previous results and question. No external request occurs in demo mode. The role switch is only a visualization, not security enforcement.

## Architecture

```text
Employee browser (approved managed device)
   | Microsoft Entra ID SSO (single tenant; delegated, PKCE)
   | question over HTTPS + user's access token
   v
Microsoft Graph Search API --> existing SharePoint search index
   | permission-trimmed titles, excerpts and original URLs
   v
Employee browser (in-memory display)
   | click original document
   v
SharePoint (original access controls apply)
```

The company-hosted static server serves application assets and non-secret configuration only; it never receives the access token, question, search results or document bytes. The browser calls Microsoft Graph directly. This edition has no upload endpoint, no database/vector index, no OpenAI/OCR calls, no analytics, no application search-history store, no document mirroring, and no write permissions. Questions and excerpts are rendered locally. A document is opened via SharePoint, not copied. Microsoft may log requests and authentication activity under its own tenant policies; managed browser/OS/network policy is outside this application's control. Browser memory is not a guarantee of physical data erasure. Search relies on Microsoft's preexisting index, so indexing and permission changes can have latency.

The app returns ranked matching passages, not generated clinical answers. Source excerpts may be incomplete, outdated, or absent. Users must inspect the original and claim approval status. This is intentional: no confidential text is sent to an unapproved model. For natural-language synthesis later, prefer a company-approved Microsoft 365 Copilot/SharePoint agent or tenant-authorized model deployment, with contractual data handling, regional processing, sensitivity policy, model logging and evaluation reviewed first. A model is not required for the initial search workflow.

## Configure a test tenant with company IT

1. Confirm SharePoint Online (the sample uses Microsoft Graph public cloud; sovereign/on-premises SharePoint needs a different configuration), the exact approved site/library URL, whether data is files or SharePoint Lists, and which employee groups may use the pilot. Do NOT share company credentials, client secrets, tokens or documents with a third-party developer.
2. The company's Entra administrator creates a **single-tenant** SPA registration, owned by the company, with redirect URI `http://localhost:4182/redirect.html` for a controlled development browser (use `localhost` in that case). In a company HTTPS deployment, use the exact approved HTTPS origin plus `/redirect.html`. The browser uses MSAL authorization code flow with PKCE; no client secret is needed.
3. Add the delegated Microsoft Graph permission `Sites.Read.All` for searching both files and list items, only if approved by IT. Do not add application permissions, write permissions, or app-only credentials. This delegated permission is broad: it allows reads of sites the signed-in user can access. The configured search path and per-result verification narrow what this app *displays*, **not** the token's authorization. Do not sell this as a site-scoped authorization guarantee. If the company insists on token-level site isolation, use a native SharePoint/SPFx web part with current-user search at approved sites or evaluate selected-site Graph endpoints with `Sites.Selected` and administrator-assigned grants; do not assume /search/query supports that permission. Native Microsoft 365 SharePoint agents may be a better choice if they already have licenses.
4. Restrict app assignment to the pilot group; approve consent under corporate policy, require MFA/Conditional Access and managed devices, and verify Purview sensitivity labels/DLP including search excerpt behavior. No app-only permission bypass. Confirm guest users and cross-tenant access policy with IT.
5. Copy `.env.example` to `.env` and set TENANT_ID, CLIENT_ID and SHAREPOINT_SCOPE. Example values are fictional; never commit a real tenant configuration or credentials. Partial/invalid configuration fails closed. Do not use a public URL or third-party hosting for real data. Use the company's approved HTTPS static hosting; configure the supplied security headers, no-store responses, secret-free config route and redirect bridge. A company-managed server may bind HOST=0.0.0.0 behind an approved HTTPS reverse proxy; do not expose plain HTTP. Keep the original upload app off the confidential deployment.
6. Run the pilot on a **test SharePoint site with synthetic documents**. Verify two users with intentionally different access. Confirm results and source URLs for allowed files/lists, denied items never appear, allowed/denied source opens, permission revocation, token expiration, group changes, sign-out and shared devices, throttling, no query/doc data in app server logs or persistent browser storage, and no outbound traffic except required Microsoft endpoints. Run a tenant-specific security review before enabling actual records. If any test fails, disable the live pilot.

## Source documentation

- Microsoft Search: https://learn.microsoft.com/en-us/graph/search-concept-files
- Delegated permissions: https://learn.microsoft.com/en-us/graph/permissions-reference
- Selected permissions: https://learn.microsoft.com/en-us/graph/permissions-selected-overview
- MSAL v5 redirect bridge: https://learn.microsoft.com/en-us/entra/msal/javascript/browser/redirect-bridge
- MSAL initialization: https://learn.microsoft.com/en-us/entra/msal/javascript/browser/initialization
- Microsoft SharePoint agents access controls: https://learn.microsoft.com/en-us/sharepoint/manage-access-agents-in-sharepoint

## Status

The fictional demo and mocked Microsoft Graph request/response logic can be tested without tenant credentials. Actual tenant authentication, search behavior, indexing, permission trimming, DLP, conditional access, and browser compatibility require a company-admin-approved pilot. No real customer data was used. Do not represent the current pilot as a production-ready or externally audited system.
