# Security Summary

**Reviewed Files**: 14  
**Issues Resolved**: 9

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Hardcoded Fallback Admin Key | `server.ts` | 146–194 | Admin endpoints fell back to a default literal admin secret when `ADMIN_SECRET_KEY` was unset, allowing anyone to authenticate if the environment variable was omitted. | High | Fixed | Removed the hardcoded default secret, made admin verification fail closed with HTTP 503 when unset, and compared SHA-256 digests with `crypto.timingSafeEqual`. |
| Unauthenticated Admin & OAuth Endpoints | `server.ts` | 315–367, 372–400, 681–735, 989–1086 | Review moderation, Square OAuth URL generation/diagnostics, auth diagnostics, and customer booking completion could be invoked without verifying admin credentials; `POST /api/customers` lacked SMS session authorization. | High | Fixed | Applied `verifyAdminAuth` to `/api/admin/reviews*`, `/api/square/oauth/authorize-url`, `/api/square/oauth/diagnostic`, `/api/square/auth-diagnostic`, and `/api/customers/complete-booking`; gated `POST /api/customers` on verified SMS OTP session or admin key. |
| Public Exposure of Client Booking Photos | `server.ts`, `server/cloudStorage.ts` | 78–80, 1279–1384; 33–47, 268–278 | Client upload directories were mounted publicly over `/uploads`, allowing unauthenticated access to uploaded customer photos. | High | Fixed | Removed `uploads/` mirroring and static serving; stored local fallback files under `private_uploads` (`0o700`/`0o600`) and mediated access strictly through token-verified `/api/photos/:bookingId/:photoKey` and `/photos/:bookingId` routes with `Cache-Control: private, no-store, max-age=0` and `Referrer-Policy: no-referrer`. |
| Non-Expiring HMAC Tokens & Hardcoded Signing Secret | `server/cloudStorage.ts` | 107–198 | Gallery tokens had no expiration timestamp and fell back to a predictable literal signing secret when environment keys were absent. | Medium | Fixed | Added `v2.<expUnix>.<hex>` expiring HMAC-SHA256 signatures bound to sanitized booking IDs and replaced the hardcoded secret fallback with a cryptographically random per-process fallback (`GALLERY_SECRET_KEY` preferred). |
| Path Traversal & Sanitization in Photo Access | `server/cloudStorage.ts` | 117–125, 234–238, 459–460 | Raw URL parameters (`bookingId`, `photoKey`) needed strict confinement before constructing filesystem paths or cloud storage keys. | High | Fixed | Enforced `sanitizeIdentifier` and `path.basename`-based `sanitizePhotoKey` across upload, move/copy association, listing, and streaming helpers. |
| Reflected XSS & Inline Event Handlers in Server HTML | `server.ts` | 19–26, 430, 525, 651–655, 1482, 1508–1520, 1753–1808 | Booking IDs, OAuth error descriptions, merchant IDs, client metadata, and signed URLs were interpolated directly into HTML and inline `onclick` attributes. | High | Fixed | Added `escapeHtml()` escaping on all interpolated HTML attributes and text nodes, and replaced inline `onclick` handlers with `data-view-url` attributes bound via `addEventListener`. |
| Unbounded File Uploads & Malformed JSON HTML Errors | `server.ts` | 1225–1316, 1816–1843 | `/api/upload-photos` had no per-IP throttling or explicit image MIME/size validation, and malformed JSON or missing `/api/*` paths returned HTML instead of JSON. | Medium | Fixed | Added per-IP upload rate limiting, a 5-photo / 10 MB per-photo MIME guard (`png`, `jpeg`, `jpg`, `webp`, `heic`, `heif`), a JSON 404 handler for `/api/*`, and a JSON Express error handler (HTTP 400/413/500). |
| Exposed Server Maps Key | `server.ts`, `vite.config.ts` | `1090-1097`; `15-19` | Server-side `GOOGLE_MAPS_API_KEY` was exposed to browsers via `/api/maps/config` and Vite defines whenever `VITE_GOOGLE_MAPS_API_KEY` was unset. | Medium | Fixed | Restricted browser config and Vite defines strictly to `VITE_GOOGLE_MAPS_API_KEY` while keeping `GOOGLE_MAPS_API_KEY` server-only on backend Places/Geocoding proxy routes. |
| Production Cloud Run Runtime Failure & Static Proxy Routing | `src/config/api.ts`, `Dockerfile`, `server.ts`, GCP Cloud Run | 29–46; 10; 40–73 | Live Cloud Run backend returns HTTP 500/503 without CORS headers (`Dockerfile` used `npm ci` without a `package-lock.json`), and `maxexpert360.ca` static hosting returns HTML 404 on `/api/*` and `/photos/*`. | High | Needs Follow-Up | Fixed CORS (`Vary: Origin`), owner SMS gallery base URL (`ownerNotificationService.ts`), `Dockerfile` `npm install`, and `maxexpert360.ca` API fallback in code; operator must inspect Cloud Run logs, configure secrets/GCS bucket IAM, and redeploy `dist/server.cjs` + static build. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `server/squareService.ts`, `server/smsService.ts` | Square and Twilio credentials are read exclusively from server `process.env`, masked in diagnostics, and never sent to browser clients or customer error messages. |
| Duplicate Booking Prevention | `server/squareService.ts`, `src/components/BookingModal.tsx` | Requests derive a deterministic SHA-256 `idempotency_key` (`clientRequestId` or phone+slot+items), coalesce concurrent in-flight promises, and cache recent results for 5 minutes. |
| Phone & Loyalty Privacy | `server.ts`, `server/smsService.ts` | Customer profile fields (`name`, `email`, `address`, `bookingHistory`) and personal loyalty tier status remain hidden behind active Twilio Verify OTP verification (`smsService.isPhoneVerified`). |
| CORS & Response Headers | `server.ts` | Restricts cross-origin credentials to `https://maxexpert360.ca`, `https://www.maxexpert360.ca`, localhost, `.ai.studio`, and `.run.app`, with `Vary: Origin` and `X-Content-Type-Options: nosniff`. |

---

## PoC Verification

### Unauthenticated Admin Request & Hardcoded Default Key Bypass
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Authentication & Predictable Default Secret |
| Impact | High |
| Affected File | `server.ts:146-194`, `server.ts:315-367`, `server.ts:720-735` |
| Test Scenario | `GET /api/admin/reviews` sent with no credentials and with the legacy default key `'maxexpert360-admin-key'` |

#### How It Was Fixed
Removed the fallback string `'maxexpert360-admin-key'` so `getConfiguredAdminKey()` reads strictly from `ADMIN_SECRET_KEY`/`ADMIN_KEY`. Added constant-time SHA-256 digest comparison (`safeEqualSecret`) inside `verifyAdminAuth` and rejected requests cleanly when unconfigured (`HTTP 503`) or mismatched (`HTTP 401`).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Client sends `GET /api/admin/reviews` with `x-admin-key: maxexpert360-admin-key` (or empty header). | Request enters `verifyAdminAuth` at `server.ts:177`. |
| 2 | When `ADMIN_SECRET_KEY` is unset, `getConfiguredAdminKey()` (`server.ts:178`) returns empty string. | Server responds `HTTP 503` fail-closed. |
| 3 | When `ADMIN_SECRET_KEY` is configured cleanly, `safeEqualSecret(token, expectedKey)` (`server.ts:187`) compares SHA-256 hashes with `crypto.timingSafeEqual` and rejects the legacy literal. | Server responds `HTTP 401` (**Handled Safely**). |

#### Conclusion
**Fix Verified** - Neither omitted credentials nor the legacy literal secret can access protected admin, OAuth, or loyalty completion routes.

---

### Private Photo Path Traversal & Unauthorized Access
#### Summary
| Field | Value |
|---|---|
| Issue Type | Path Traversal & Unauthenticated File Exposure |
| Impact | High |
| Affected File | `server.ts:1320-1396`, `server/cloudStorage.ts:117-125,150-198,459-466` |
| Test Scenario | `GET /api/photos/..%2F..%2Fetc/passwd?token=invalid` and `GET /photos/SQ123` without a valid HMAC token, plus `GET /uploads/<photo>` |

#### How It Was Fixed
Removed the static `/uploads` mount completely and moved local storage into `private_uploads`. Every photo route enforces `cloudStorageService.verifyAccessToken` (validating expiring `v2.<exp>.<hex>` HMAC tokens) and strips directory traversal sequences via `sanitizeIdentifier` and `path.basename`-based `sanitizePhotoKey`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated `GET /api/photos/...` or expired `v2` token enters handler at `server.ts:1328`. | `verifyAccessToken` verifies expiry (`cloudStorage.ts:175`) and HMAC (`cloudStorage.ts:184`), returning `false`. |
| 2 | Server immediately returns `HTTP 403` before any filesystem or bucket lookup. | Unauthorized access blocked. |
| 3 | If an authorized token accompanies `..%2F` in `bookingId` or `photoKey`, `sanitizeIdentifier`/`sanitizePhotoKey` (`cloudStorage.ts:459-460`) strips slashes and `.` segments cleanly. | Request cannot escape `private_uploads/<bookingId>/`; `/uploads/*` is not mounted (**Handled Safely**). |

#### Conclusion
**Fix Verified** - Private booking photos are inaccessible without a valid non-expired HMAC token or admin key, and path traversal payloads stay confined.

---

### Reflected HTML Injection in Private Photo Gallery
#### Summary
| Field | Value |
|---|---|
| Issue Type | Reflected Cross-Site Scripting in Server-Rendered HTML |
| Impact | High |
| Affected File | `server.ts:19-26,1482,1513-1520,1753-1800` |
| Test Scenario | `GET /photos/%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E?token=<valid_hmac>` |

#### How It Was Fixed
Added `escapeHtml()` to encode `&`, `<`, `>`, `"`, and `'` across all interpolated values in OAuth callback pages and `/photos/:bookingId` gallery responses, and eliminated inline `onclick="..."` script attributes in favor of `data-view-url` attributes bound with `addEventListener`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request with `<img src=x onerror=alert(1)>` in `bookingId` passes or fails token verification cleanly at `server.ts:1395`. | Route renders unauthorized card (`1482`) or authorized gallery (`1753`). |
| 2 | All dynamic strings pass through `escapeHtml(...)` (`server.ts:19-26`). | Payload renders literally as `&lt;img src=x onerror=alert(1)&gt;` with zero executable markup. |
| 3 | Photo card click handlers read `el.getAttribute('data-view-url')` via `addEventListener` (`server.ts:1794-1797`). | Zero inline JS event execution vectors (**Handled Safely**). |

#### Conclusion
**Fix Verified** - User-controlled URL parameters and metadata are HTML-escaped and cannot inject executable scripts into the gallery or OAuth callback pages.
