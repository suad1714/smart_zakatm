# Manobshetu (মানবসেতু)

### মানুষের জন্য, মানুষের পাশে

Manobshetu is a responsive, full-stack humanitarian web application designed to connect individuals, charitable organizations, hospitals, volunteers, and blood donors across Bangladesh through a unified digital platform.

The platform integrates Zakat calculation, Sadaqah distribution, hospital-verified patient funding, volunteer coordination, blood donation management, public transparency, digital verification, and an AI-powered Zakat Assistant.

## Core Features

### 1. Zakat and Sadaqah Management

- Automated Zakat calculation based on cash, gold, silver, investments, business assets, and deductible liabilities.
- Gold and silver Nisab selection.
- Bangladesh-specific Vori and gram conversion.
- Lunar-year (Hawl) eligibility confirmation.
- Scholar-approved Zakat recipient distribution.
- Verified charitable campaigns.
- Hospital-verified patient bill funding.
- Customized donation allocation.
- Donation history and payment tracking.
- Downloadable PDF receipts.
- Annual Zakat financial statements.
- Ramadan Zakat planning.
- Auto-Pay plan management.
- AI-powered informational Zakat Assistant.

### 2. Volunteer Management System

- Volunteer registration and profile management.
- Volunteer opportunity discovery.
- Mission applications and assignment tracking.
- Volunteer categories and team management.
- QR-based attendance recording.
- Coordinator-approved service hours.
- Downloadable volunteer ID cards.
- Verifiable volunteer certificates.
- Volunteer performance and activity reports.
- Administrative volunteer coordination.

### 3. Blood Donation Network

- Blood donor registration and profile management.
- Blood group and location-based donor search.
- Blood donation availability management.
- Hospital blood requests.
- Consent-based donor contact requests.
- Blood donation history.
- Donor privacy and eligibility controls.
- Hospital directory management.
- Blood donation camp registration and management.
- Administrative monitoring and reporting.

### 4. Public Transparency and Verification

- Public humanitarian impact dashboard.
- Database-driven donation and distribution records.
- Hospital funding transparency.
- Volunteer service-hour reporting.
- Public donation receipt verification.
- Volunteer ID and certificate verification.
- Blood request verification.
- Downloadable humanitarian impact reports.

### 5. User Authentication and Account Management

- Unified user registration and login.
- Email and password authentication.
- Firebase-based Google Sign-In.
- OTP-based authentication and password recovery.
- Secure session management.
- Password change and session revocation.
- Role-based access control.
- Individual member dashboards.
- In-app notifications.
- Bangla and English language preferences.

### 6. Administrative Management

- Centralized administrative command center.
- User and permission management.
- Patient case verification.
- Financial transaction reconciliation.
- Zakat configuration management.
- Volunteer operations management.
- Blood donation operations management.
- PDF and CSV report generation.
- System health monitoring.
- Database backup and backup verification.
- Administrative audit logs.

## Technology Stack and Architecture

| Component | Technology |
|---|---|
| Frontend | React 19 |
| Programming Language | TypeScript |
| Build Tool | Vite |
| UI Framework | Tailwind CSS v4 |
| Backend | Node.js and Express.js |
| API Architecture | REST API (`/api/v1/*`) |
| Primary Database | SQLite (`node:sqlite`) |
| Cloud Database Integration | PostgreSQL / Google Cloud SQL |
| ORM and Schema Tooling | Drizzle ORM and Drizzle Kit |
| Authentication | Firebase Authentication and server-side sessions |
| Password Security | bcryptjs |
| AI Integration | Google Gemini API (`@google/genai`) |
| PDF Generation | PDFKit |
| Data Visualization | Recharts |
| Icons | Lucide React |
| Animation | Motion |
| Localization | Bangla and English |
| Testing | Node.js Test Runner and TSX |
| Deployment Configuration | Google AI Studio and Netlify |

## System Architecture

Manobshetu follows a modular, layered client-server architecture that separates presentation, application logic, business rules, data persistence, and external service integrations.

**Presentation Layer:** React-based responsive user interface supporting desktop, tablet, and mobile devices.

**Application Layer:** Express.js backend providing versioned REST APIs, authentication, request validation, access control, and application workflows.

**Business Logic Layer:** Independent domain modules responsible for Zakat calculations, donation allocations, transactions, volunteer operations, and blood donation management.

**Data Layer:** Relational SQLite database with foreign-key enforcement and optional PostgreSQL-based Cloud SQL integration for supported user, Zakat calculation, and donation records.

**Integration Layer:** Firebase Authentication, Google Gemini AI, payment provider adapters, PDF generation, and notification services.

## Project Structure

```text
Manobshetu/
├── src/
│   ├── assets/
│   ├── components/
│   ├── context/
│   ├── db/
│   ├── domain/
│   ├── i18n/
│   ├── lib/
│   ├── pages/
│   ├── services/
│   ├── App.tsx
│   ├── main.tsx
│   └── index.css
│
├── server/
│   ├── config/
│   ├── db/
│   │   ├── cloud/
│   │   └── sqlite/
│   ├── lib/
│   ├── middleware/
│   ├── routes/
│   │   └── v1/
│   ├── services/
│   │   ├── auth/
│   │   ├── community/
│   │   ├── operations/
│   │   └── zakat/
│   ├── tests/
│   ├── types/
│   └── app.ts
│
├── public/
├── server.ts
├── package.json
├── .env.example
├── firebase-applet-config.json
├── netlify.toml
├── index.html
└── README.md
```

## Database Management

Manobshetu uses a relational SQLite database with foreign-key enforcement to maintain data consistency and integrity.

The database manages:

- Users, sessions, OTP codes, and user permissions.
- Zakat calculations and system configurations.
- Recipients, campaigns, and patient cases.
- Donations, allocations, receipts, and transactions.
- Auto-Pay plans, Ramadan plans, and reminders.
- Volunteer profiles, opportunities, applications, and assignments.
- Volunteer teams, attendance, service hours, and certificates.
- Blood donor profiles, requests, consent, and donation records.
- Hospitals, blood donation camps, and registrations.
- AI conversations and approved knowledge items.
- Notifications and administrative audit logs.

Optional Google Cloud SQL integration supports PostgreSQL-based storage for selected user, Zakat calculation, and donation records.

## REST API Modules

All backend application endpoints are organized under the versioned `/api/v1/` architecture.

| API Endpoint | Responsibility |
|---|---|
| `/api/v1/auth` | Authentication and account management |
| `/api/v1/public` | Public information and verification |
| `/api/v1/donor` | Zakat calculations and donations |
| `/api/v1/autopay` | Recurring donation plan management |
| `/api/v1/planner` | Ramadan Zakat planning |
| `/api/v1/assistant` | AI Zakat Assistant |
| `/api/v1/volunteers` | Volunteer management |
| `/api/v1/blood` | Blood donation network |
| `/api/v1/notifications` | User notifications |
| `/api/v1/admin` | Administrative operations |
| `/api/v1/webhooks` | Payment callback processing |
| `/api/v1/cloud` | Cloud SQL integration |

## Application Security

Manobshetu implements multiple security controls to protect user information and maintain application integrity.

- Bcrypt password hashing.
- HTTP-only cookie-based sessions.
- Role-based and capability-based access control.
- Cross-Site Request Forgery (CSRF) origin validation.
- Authentication rate limiting.
- Account lockout protection.
- OTP verification controls.
- HMAC-SHA256 payment callback verification.
- Transaction idempotency controls.
- Server-side input validation.
- Personal information redaction in AI requests.
- Environment-based secret management.
- Administrative audit logging.
- Database backup and verification.
- Restricted administrative access.
- Consent-based blood donor information sharing.

## AI-Powered Zakat Assistant

The platform integrates Google's Gemini AI through the server-side `@google/genai` SDK.

The assistant provides informational guidance regarding Zakat calculation, Nisab, eligibility, and distribution using scholar-approved knowledge items.

The AI module incorporates personal information redaction, rate limiting, knowledge retrieval, and fallback responses when the Gemini API is unavailable.

The assistant is intended for informational purposes and does not replace qualified Islamic scholars or independently issue religious rulings.

## Running the Project Locally

### Prerequisites

- Node.js 22.13 or later with `node:sqlite` support.
- npm package manager.
- Git.
- A modern web browser.

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env` and configure the required environment variables.

```env
PORT=3000
APP_URL=http://localhost:3000

SESSION_SECRET=
WEBHOOK_SECRET=

SQLITE_DB_PATH=./data/manobshetu.db

PAYMENT_MODE=mock
SANDBOX_OTP_PREVIEW=true

GEMINI_API_KEY=

ADMIN_EMAIL=manobshetuadmin@gmail.com
ADMIN_INITIAL_PASSWORD=

VITE_ENABLE_STATIC_DEMO=false
```

Optional Cloud SQL configuration:

```env
SQL_HOST=
SQL_DB_NAME=
SQL_USER=
SQL_PASSWORD=
```

Optional payment provider configuration:

```env
BKASH_APP_KEY=
BKASH_APP_SECRET=
BKASH_USERNAME=
BKASH_PASSWORD=

NAGAD_MERCHANT_ID=
NAGAD_PRIVATE_KEY=
NAGAD_PUBLIC_KEY=

SSLCOMMERZ_STORE_ID=
SSLCOMMERZ_STORE_PASSWORD=
```

All credentials and API keys must be stored securely and must not be committed to the Git repository.

### 3. Start the Development Server

```bash
npm run dev
```

Access the application at:

```text
http://localhost:3000
```

### 4. Run Automated Tests

```bash
npm test
```

### 5. Run TypeScript Validation

```bash
npm run lint
```

### 6. Build the Application

```bash
npm run build
```

### 7. Start the Production Server

Configure the required production secrets, persistent database storage, and application URL before running:

```bash
npm start
```

## Account Setup

### Member Account

New members can create an account through the registration page and access the Zakat, volunteer, and blood donation modules using a unified account.

### Administrator Account

The administrator account is configured through environment variables.

```env
ADMIN_EMAIL=manobshetuadmin@gmail.com
ADMIN_INITIAL_PASSWORD=
```

The initial administrator password must be configured securely during application setup.

Legacy Smart Zakat demonstration accounts and associated demonstration transaction records are removed through the application's database initialization and cleanup procedures.

## Live and Simulated Integrations

### Implemented Functional Components

- SQLite relational database persistence.
- Zakat calculation and distribution algorithms.
- User authentication and session management.
- Volunteer registration and coordination.
- Blood donor and request management.
- In-app notifications.
- Public verification.
- PDF and CSV report generation.
- Financial transaction recording.
- Administrative audit logging.
- Database backup management.
- Bilingual localization.

### Configuration-Dependent Integrations

- Google Gemini AI Assistant.
- Firebase Google Sign-In.
- PostgreSQL / Google Cloud SQL integration.

These integrations require valid external service configurations and credentials.

### Simulated or Pending External Integrations

- bKash payment gateway.
- Nagad payment gateway.
- Card payment gateway.
- Bank transfer processing.
- SSLCommerz live payment integration.
- External SMS delivery.
- External email delivery.
- Automatic recurring financial transactions through live payment providers.

The current payment adapters implement sandbox transaction processing. Real financial transactions require completed live gateway integrations, appropriate merchant credentials, and end-to-end verification.

## Business Rules and Data Integrity

### Zakat Calculation

The application calculates Zakat using the following business rules:

```text
Zakatable Wealth =
Cash + Gold Value + Silver Value
+ Investments + Business Assets

Net Wealth =
Maximum of (Zakatable Wealth - Deductible Liabilities) or 0

Zakat Payable =
Net Wealth × 2.5%
```

Zakat becomes payable when the selected Nisab threshold and lunar-year eligibility conditions are satisfied.

### Donation Distribution

- Donation allocation percentages must equal 100%.
- Only scholar-approved recipients are eligible for Zakat distribution.
- Hospital patient cases must be verified before receiving funding.
- Patient funding must not exceed the remaining required amount.
- Duplicate transactions are controlled through idempotency validation.
- Sandbox transactions must remain distinguishable from real financial transactions.

### Volunteer Management

- Volunteer applications and assignments are recorded systematically.
- Service hours require authorized review.
- Volunteer credentials and certificates support public verification.
- Attendance records are maintained for reporting and accountability.

### Blood Donation Management

- Donor contact information is protected through consent controls.
- Blood donor availability and donation history are maintained.
- Donation interval and eligibility checks support donor safety.
- Final medical eligibility must be determined by qualified healthcare professionals.
- Hospital blood requests and donor responses are tracked.

## Software Testing

The project includes automated unit, integration, security, and operational tests covering:

- Zakat calculation accuracy.
- Donation allocation rules.
- Financial transaction processing.
- REST API functionality.
- Volunteer workflows.
- Blood donation workflows.
- Security and authentication controls.
- Administrative operations.
- Report generation.
- Application hardening.

Tests can be executed using:

```bash
npm test
```

## Deployment

The project includes configuration for Google AI Studio and Netlify-based frontend deployment.

A complete production deployment requires an operational Node.js backend, persistent database storage, HTTPS, secure environment variables, and properly configured external integrations.

A static frontend deployment alone does not provide full backend functionality.

## Current Limitations and Future Improvements

- Complete live payment gateway integration.
- External SMS and email notification delivery.
- Live recurring payment execution.
- Expansion of Cloud SQL integration.
- Automated metal price updates.
- Further verification of Ramadan calendar configurations.
- Expanded hospital and charitable organization onboarding.
- Independent production security assessment.
- Formal stakeholder approval of outstanding SRS business rules.

## Project Objective

Manobshetu aims to establish a transparent, accessible, and accountable humanitarian ecosystem in Bangladesh by combining financial assistance, volunteer participation, and blood donation services within a single digital platform.

The system seeks to bridge the gap between people who need assistance and individuals or organizations willing to provide support through structured digital workflows, verification mechanisms, and responsible data management.

**Manobshetu — Connecting People, Empowering Humanity.**

**মানবসেতু — মানুষের জন্য, মানুষের পাশে।**
