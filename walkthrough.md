# Security Summary

**Reviewed Files**: 42
**Issues Resolved**: 14

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Hardcoded Admin Password Fallback | `server/db/sqlite/client.ts` | 40 | Fresh databases seeded a hardcoded fallback password for the sole admin account when `ADMIN_INITIAL_PASSWORD` was unset. | Critical | Fixed | Removed the hardcoded password fallback; fresh installs without `ADMIN_INITIAL_PASSWORD` enter a one-time unclaimed setup state (`!UNCLAIMED!`) claimed via `POST /api/v1/auth/admin-claim` and `ADMIN_EMAIL` / `ADMIN_INITIAL_PASSWORD` environment variables. |
| Browser Session Token Exposure | `server/routes/v1/auth.ts` | 76 | Auth endpoints returned raw `sessionToken` values in JSON responses, and the frontend stored them in `sessionStorage` where scripts could read them. | High | Fixed | Removed `sessionToken` from all JSON responses, issued `HttpOnly`, `SameSite`, `Secure` `sz_session` cookies, and cleared legacy `sessionStorage` tokens in `src/services/api.ts`. |
| Plaintext Database Session Storage | `server/middleware/auth.ts` | 15 | Session tokens were persisted and looked up directly in `sessions.token` as raw strings. | High | Fixed | Hashed session tokens with SHA-256 (`hashSessionToken`) before storing or querying `sessions.token`, so database read exposure cannot yield usable session cookies. |
| Permissive CSRF & CORS Handling | `server/middleware/auth.ts` | 306 | Mutating cross-origin requests sending `X-Requested-With` were allowed, and `/api` had no strict `Origin` CORS allowlist. | High | Fixed | `verifyCsrfOrigin` now blocks any mismatched `Origin` immediately with `403`, and `server/app.ts` enforces strict same-host / `APP_URL` CORS checks with `Vary: Origin`. |
| OTP Brute-Force & Lockout Bypass | `server/services/auth/authService.ts` | 280 | Incorrect OTP attempts were not counted or invalidated per code, and `verifyOtpLogin` did not enforce temporary `locked_until` lockouts. | High | Fixed | Added `otp_codes.attempts` migration, constant-time hash comparison, 5-attempt OTP invalidation (`OTP_LOCKED`), `locked_until` enforcement on OTP sign-in, and granular rate limiters (`loginLimiter`, `otpSendLimiter`, `otpVerifyLimiter`). |
| Unsigned Guest AI Session Header | `server/routes/v1/assistant.ts` | 19 | Guest assistant conversations trusted an unsigned client-supplied `x-guest-session` header, allowing another guest's thread ID to be guessed or spoofed. | Medium | Fixed | Replaced `x-guest-session` with an HMAC-SHA256 signed `HttpOnly` `sz_guest` cookie verified via `crypto.timingSafeEqual`. |
| Cross-User Plan & Calculation IDOR | `server/routes/v1/planner.ts` | 140 | `PUT /ramadan` and `POST /donor/donations/checkout` accepted `savedZakatCalculationId` or `planId` without checking record ownership. | Medium | Fixed | Added strict `user_id` ownership verification in both routes, returning `403 FORBIDDEN` when referencing another user's calculation or Ramadan plan. |
| Cloud SQL Donation Status Spoofing | `server/routes/v1/cloudsql.ts` | 115 | `POST /api/v1/cloud/donations` accepted client-supplied `status`, `receiptRef`, and unvalidated numeric fields, without route-level rate limiting. | Medium | Fixed | Added `cloudLimiter` (30 req/min), strict numeric/enum checks via `parseFiniteNumber` and `validatePaymentMethod`, and forced `status: 'pending'` with `receiptRef: null` on direct writes. |
| Missing Numeric & ID Validation | `server/lib/validation.ts` | 15 | Multiple route handlers parsed `:id` parameters and numeric inputs directly with `Number()`, allowing `NaN`, non-positive IDs, and unbounded values. | Medium | Fixed | Created shared validators (`parsePositiveIntId`, `parseFiniteNumber`, `parsePaginationParam`, `validatePasswordStrength`) and enforced them across donor, admin, planner, blood, volunteer, autopay, notification, public, and webhook routes. |
| Unsafe URL & CSV Formula Injection | `src/lib/urlSafety.ts` | 1 | Hospital websites, volunteer avatars, image props, and CSV exports allowed `javascript:`/`data:` URLs and whitespace-prefixed spreadsheet formulas (` =SUM(...)`). | Medium | Fixed | Enforced `isSafeWebUrl` on server writes and in `src/components/SafeImage.tsx`, and unified all CSV exports onto shared `sanitizeCsvCell` neutralizing formula triggers even after leading whitespace. |
| Missing Security Headers & HTTPS Redirect | `server/app.ts` | 17 | Express did not set CSP, HSTS, `Permissions-Policy`, `Referrer-Policy`, `X-Content-Type-Options`, COOP, HTTPS redirect, or slow-request server timeouts. | Medium | Fixed | Configured strict CSP (`object-src 'none'`, no inline scripts in production `script-src`), HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP `same-origin-allow-popups`, production HTTPS redirect, `1mb` JSON limit, and 30s/15s HTTP timeouts in `server.ts`. |
| Unbounded SQLite Backups & Permissions | `server/db/sqlite/client.ts` | 66 | Automated daily SQLite backups were absent, `backups/` lacked gitignore protection, and backup files used default directory/file permissions. | Medium | Fixed | Added automated daily `VACUUM INTO` backups (`0o700` directory, `0o600` files, 14-day retention), `backups/` in `.gitignore`, backup verification endpoints, and external off-site replication guidance. |
| Sensitive Fields in Error & Audit Logs | `server/services/auth/auditService.ts` | 3 | Error catch blocks logged full error objects, and structured security event logging/field scrubbing were incomplete. | Low | Fixed | Restricted error catch logs to `err.message`, added recursive `scrubSensitiveFields` redaction, and added `logSecurityEvent` across auth, RBAC, CSRF, CORS, and webhook failures. |
| Previously Committed Environment Secrets | `.env` | — | Existing `.env` file previously held live secrets (`GEMINI_API_KEY`, `SESSION_SECRET`, `WEBHOOK_SECRET`, Cloud SQL password). | High | Needs Follow-Up | Rotate all previously exposed `.env` keys/passwords, inject strong secrets via Cloud Run Secret Manager / environment configuration, and restrict Firebase web API keys by HTTP referrer in Google Cloud Console. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Gemini Routing | `server/services/zakat/aiService.ts` | Gemini API calls run exclusively server-side using `process.env.GEMINI_API_KEY` with a 12-second timeout and fallback knowledge base; no server secrets are bundled into client assets. |
| Database Parameterization | `server/db/sqlite/queries.ts` | All SQLite and Cloud SQL Drizzle queries bind user-supplied values via prepared statement placeholders rather than string interpolation. |
| Admin & Coordinator RBAC | `server/routes/v1/admin.ts` | Administrative and coordinator routes enforce server-side `requireAuth`, `requireRole`, and `requireCapability` middleware before processing any privileged action. |
| Payment Integrity & Webhooks | `server/services/zakat/paymentAdapters.ts` | Checkout totals, idempotency keys, HMAC-SHA256 webhook signatures (`timingSafeEqual`), and atomic campaign balance/refund updates are enforced server-side. |

## PoC Verification

### Plaintext Session Token Exposure & Database Hash Verification
#### Summary
| Field | Value |
|---|---|
| Issue Type | Sensitive Session Credential Exposure |
| Impact | High |
| Affected File | `server/routes/v1/auth.ts:121`, `server/middleware/auth.ts:36` |
| Test Scenario | Sign in or register via `/api/v1/auth/login` or `/api/v1/auth/register` and inspect the JSON response body, `Set-Cookie` header, and `sessions` table. |

#### How It Was Fixed
The auth handlers now issue the raw session token strictly inside an `HttpOnly`, `SameSite`, `Secure` cookie (`sz_session`) while storing only its SHA-256 digest in `sessions.token` and omitting `sessionToken` from JSON responses. Frontend API clients authenticate with `credentials: 'include'` and purge legacy `sessionStorage` keys on load.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/v1/auth/register` creates a user and calls `createSession(user.id)` (`server/routes/v1/auth.ts:107`). | Session token generated |
| 2 | `createSession` computes `hashSessionToken(token)` via SHA-256 and inserts the digest into `sessions.token` (`server/middleware/auth.ts:39-47`). | Raw token omitted from SQLite DB |
| 3 | `setSessionCookie` sets `HttpOnly` `sz_session`, and JSON response returns only `{ user }` (`server/routes/v1/auth.ts:108-111`). | **Handled Safely** |

---

### Unclaimed Admin Fallback Removal & First-Run Claim Flow
#### Summary
| Field | Value |
|---|---|
| Issue Type | Hardcoded Default Admin Credential |
| Impact | Critical |
| Affected File | `server/db/sqlite/client.ts:40`, `server/routes/v1/auth.ts:76` |
| Test Scenario | Boot a clean database without `ADMIN_INITIAL_PASSWORD`, attempt `POST /api/v1/auth/login` with legacy credentials, then claim via `POST /api/v1/auth/admin-claim`. |

#### How It Was Fixed
Removed the hardcoded fallback password string. Fresh databases without `ADMIN_INITIAL_PASSWORD` initialize the admin row with `!UNCLAIMED!`, requiring one-time setup via `POST /api/v1/auth/admin-claim` with password-strength validation before logins are permitted.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `ensureSoleAdminAccount` writes `ADMIN_CLAIM_SENTINEL` (`!UNCLAIMED!`) when `ADMIN_INITIAL_PASSWORD` is absent (`server/db/sqlite/client.ts:854`). | No default password seeded |
| 2 | `authenticateWithPassword` sees `!UNCLAIMED!` and throws `AuthError('ADMIN_SETUP_REQUIRED', ..., 403)` (`server/services/auth/authService.ts:174`). | Legacy login blocked (`403`) |
| 3 | `claimInitialAdminAccount` enforces `validatePasswordStrength`, hashes the chosen password, and blocks repeat claims with `409` (`server/routes/v1/auth.ts:76-94`). | **Handled Safely** |

---

### Cross-Site Request Forgery & Unauthorized CORS Origin Blocking
#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-Origin Mutation & Permissive CORS |
| Impact | High |
| Affected File | `server/app.ts:83`, `server/middleware/auth.ts:306` |
| Test Scenario | Send `POST /api/v1/auth/login` with `Origin: https://evil.example` and `X-Requested-With: XMLHttpRequest`. |

#### How It Was Fixed
The API middleware validates `Origin` against the request host and `serverConfig.appUrl` before executing route handlers, while `verifyCsrfOrigin` rejects any mismatched `Origin` unconditionally before checking bearer tokens or headers.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request reaches `/api` CORS guard with `Origin: https://evil.example` (`server/app.ts:83-90`). | Origin fails `isCorsOriginAllowed` |
| 2 | `logSecurityEvent` records `CORS_ORIGIN_BLOCKED` and returns `403 CORS_FORBIDDEN` (`server/app.ts:91-104`). | Mutation never reaches handler |
| 3 | Direct `verifyCsrfOrigin` checks on mutating routes also reject mismatched `Origin` with `403 CSRF_ORIGIN_MISMATCH` (`server/middleware/auth.ts:319-334`). | **Handled Safely** |

---

### OTP Verification Brute-Force & Account Lockout Enforcement
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Verification Attempt Throttling |
| Impact | High |
| Affected File | `server/services/auth/authService.ts:280` |
| Test Scenario | Issue a 6-digit OTP, submit 5 incorrect guesses (`000000`), then attempt verification with the real 6-digit code; also attempt OTP sign-in while `locked_until` is active. |

#### How It Was Fixed
Added per-OTP `attempts` tracking, constant-time hash comparison, automatic OTP invalidation (`used = 1`) after 5 wrong guesses, `locked_until` enforcement inside `verifyOtpLogin`, and dedicated rate limiters (`otpSendLimiter`, `otpVerifyLimiter`).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Attempts 1–4 fail `safeEqualHex` and increment `otp_codes.attempts` (`server/services/auth/authService.ts:316-323`). | Returns `401 INVALID_OTP` |
| 2 | Attempt 5 marks `used = 1`, logs `OTP_BRUTE_FORCE_INVALIDATED`, and throws `429 OTP_LOCKED` (`server/services/auth/authService.ts:318-337`). | Subsequent real code rejected |
| 3 | `verifyOtpLogin` also rejects active `locked_until` accounts with `423 ACCOUNT_LOCKED` (`server/services/auth/authService.ts:352-360`). | **Handled Safely** |

---

### Cross-User Zakat Calculation & Ramadan Plan IDOR Prevention
#### Summary
| Field | Value |
|---|---|
| Issue Type | Insecure Direct Object Reference (IDOR) |
| Impact | Medium |
| Affected File | `server/routes/v1/planner.ts:140`, `server/routes/v1/donor.ts:407` |
| Test Scenario | Donor B attempts `PUT /api/v1/planner/ramadan` with Donor A's `savedZakatCalculationId`, or `POST /api/v1/donor/donations/checkout` with Donor A's `planId`. |

#### How It Was Fixed
Both endpoints now query SQLite filtering by both resource ID and `req.user.id` before persisting the reference, returning `403 FORBIDDEN` on ownership mismatch.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Donor B submits `savedZakatCalculationId` belonging to Donor A to `PUT /api/v1/planner/ramadan` (`server/routes/v1/planner.ts:130-135`). | ID parsed cleanly |
| 2 | Ownership query `WHERE id = ? AND user_id = ?` returns `undefined` (`server/routes/v1/planner.ts:141-143`). | Cross-owner reference detected |
| 3 | Handler immediately returns `403 FORBIDDEN` (`server/routes/v1/planner.ts:145-151`); checkout enforces the identical check for `planId` (`server/routes/v1/donor.ts:407-416`). | **Handled Safely** |

---

### Unsafe URL & CSV Formula Injection Neutralization
#### Summary
| Field | Value |
|---|---|
| Issue Type | Scriptable URL & Spreadsheet Formula Injection |
| Impact | Medium |
| Affected File | `src/lib/urlSafety.ts:1`, `server/routes/v1/blood.ts`, `server/services/operations/reportService.ts` |
| Test Scenario | Submit `javascript:alert(1)` in hospital `website` or volunteer `profilePictureUrl`, and pass `'  =SUM(A1:A5)'` into `sanitizeCsvCell`. |

#### How It Was Fixed
Centralized URL scheme validation (`isSafeWebUrl`) rejects non-HTTP(S) schemes and protocol-relative URLs on both server writes and `SafeImage` renders, while `sanitizeCsvCell` prefixes dangerous formula triggers (even with leading whitespace) before RFC-4180 CSV quoting.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `javascript:alert(1)` enters `createHospital` or `registerVolunteer` and passes to `isSafeWebUrl` (`src/lib/urlSafety.ts:1`). | Rejected as unsafe protocol |
| 2 | Service throws `400 INVALID_URL` / `InputValidationError` before database insert (`server/services/operations/operationsService.ts`). | Unsafe URL blocked |
| 3 | `sanitizeCsvCell('  =SUM(A1:A5)')` trims leading whitespace, detects `=`, and outputs `"'  =SUM(A1:A5)"` (`src/lib/urlSafety.ts:28-35`). | **Handled Safely** |

---

### Tampered Guest Cookie & Cloud SQL Status Spoofing Defense
#### Summary
| Field | Value |
|---|---|
| Issue Type | Client-Controlled Trust Boundary Tampering |
| Impact | Medium |
| Affected File | `server/routes/v1/assistant.ts:28`, `server/routes/v1/cloudsql.ts:115` |
| Test Scenario | Send forged `Cookie: sz_guest=<id>.tampered` to `/api/v1/assistant/conversations/latest`, and send `{ amountBdt: 1000, status: 'succeeded', receiptRef: 'FAKE-1' }` to `POST /api/v1/cloud/donations`. |

#### How It Was Fixed
Guest AI threads ignore arbitrary client headers and verify an HMAC-SHA256 signature on `sz_guest` using `crypto.timingSafeEqual`. Direct Cloud SQL donation writes validate numeric bounds and payment methods while forcing `status: 'pending'` and `receiptRef: null`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Forged `sz_guest` signature enters `verifySignedGuestCookie` (`server/routes/v1/assistant.ts:28-39`). | `timingSafeEqual` returns `false` |
| 2 | `resolveSessionKey` returns `null`, and `/conversations/latest` responds with `messages: []` (`server/routes/v1/assistant.ts:110-115`). | Forged guest session isolated |
| 3 | `POST /api/v1/cloud/donations` ignores client `status`/`receiptRef` and persists `{ status: 'pending', receiptRef: null }` (`server/routes/v1/cloudsql.ts:127-135`). | **Handled Safely** |
