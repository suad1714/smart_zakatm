# Smart Zakat

Responsive full-stack web application for Zakat calculation, scholar-approved recipient distribution, verified hospital patient bill funding, Ramadan Zakat planning, Auto-Pay management, bilingual Bangla/English localization, and an informational AI Zakat Assistant.

## Stack Choice & Architecture

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4
- **Backend:** Express (`server.ts` + `/server/`) with versioned REST APIs (`/api/v1/*`)
- **Database:** Relational SQLite (`node:sqlite` `DatabaseSync` with `PRAGMA foreign_keys = ON`) storing users, sessions, OTP codes, Zakat calculations, recipients, campaigns, patient cases, donations, allocations, receipts, Auto-Pay plans, language preferences, Ramadan plans, reminders, AI conversations/messages, approved knowledge items, system configuration, and audit logs.
- **PDF Generation:** `pdfkit` for downloadable proof-of-payment receipts and Zakat-only yearly statements.
- **AI Assistant:** Server-side `@google/genai` (`gemini-4-hydrogen`) grounded in scholar-approved knowledge items, with PII redaction, rate limiting, and static-knowledge fallback when no API key is configured.

### Project Structure

```text
src/
  domain/          # Pure business rules (Zakat, allocations, transactions, types) + node:test suites
  i18n/            # English & Bangla dictionaries and localized BDT/date formatters
  services/        # Typed fetch API client
  context/         # AppContext (auth session, language preference, giving flow draft)
  components/      # Shared Layout and resilient SafeImage
  pages/           # All 13 SRS/UI screens
server/
  config.ts        # Environment & configurable defaults
  db/              # SQLite schema, consistent demo seed, query hydrators
  middleware/      # HTTP-only cookie sessions, RBAC, sliding-window rate limits
  services/        # Auth (bcrypt, BR-1 lockout, OTP), payment adapters, PDF, AI, audit log
  routes/v1/       # Versioned API route modules (auth, public, donor, autopay, planner, assistant, admin, webhooks)
```

## Running Locally

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure environment variables (copy `.env.example` to `.env` if running outside AI Studio):
   - `PORT` (default `3000`)
   - `SESSION_SECRET`, `WEBHOOK_SECRET`
   - `GEMINI_API_KEY` (optional for AI Assistant; falls back gracefully to scholar-approved static knowledge when unset)
   - `PAYMENT_MODE="sandbox"`
3. Run unit & integration tests:
   ```bash
   npx --yes tsx --test src/domain/*.test.ts server/services/api.test.ts
   ```
4. Start the development server:
   ```bash
   npm run dev
   ```
5. Build & start production bundle:
   ```bash
   npm run build
   npm start
   ```

## Demo Credentials (Sandbox)

- **Donor Account:** `rahim@example.com` / `DonorPass123!` (or quick-fill button on `/login`)
- **Admin Account:** `admin@smartzakat.org` / `AdminPass123!` (or quick-fill button on `/login`)

## Live vs. Simulated Integrations

- **Live:** SQLite relational persistence, Zakat & allocation math, PDF receipt & yearly Zakat statement generation, server-side Gemini AI Zakat Assistant (when `GEMINI_API_KEY` is present).
- **Simulated (Sandbox):** bKash, Nagad, Card Gateway, and Bank Transfer run through replaceable `PaymentProviderAdapter` implementations in sandbox mode with HMAC-SHA256 signed callback verification; SMS OTP and Email reminders run in sandbox mode without external SMS/SMTP delivery.

## SRS Discrepancies & Unresolved Appendix D Decisions (TBD)

- **D-1 (Calculator Baseline Discrepancy):** The baseline UI screenshot showed Cash BDT 450,000 + Investments BDT 120,000 = BDT 570,000 while displaying Zakatable Wealth BDT 530,000. Our implementation strictly follows SRS BR-3/BR-4/BR-5 (`zakatableWealth = cash + goldValue + silverValue + investments`, `netWealth = zakatableWealth - debts`).
- **D-2 (Dashboard vs History Total Discrepancy):** The baseline UI showed Dashboard Total Given BDT 87,500 while four History rows summed to BDT 92,500. Seeded demo data is normalized so Dashboard, History, and all four seeded rows sum consistently to BDT 87,500 (`is_demo = 1`), and all totals derive directly from verified `succeeded` transactions.
- **Unresolved TBDs Preserved Explicitly:** Gold/silver metal prices and Nisab basis (D-3) are stored in `system_config` and editable by Admin; lunar-year confirmation (D-4) is an explicit donor checkbox; minimum donation (`BDT 100`, D-6), Ramadan calendar dates (D-13), and over-funded case surplus handling (D-9: currently prevented by capping against remaining need) remain configurable pending formal stakeholder sign-off.
