# ACADEX — Institution Management System
**Developed by The Digital Studio**

ACADEX is a comprehensive, multi-tenant Institution and Academy Management SaaS platform engineered for managing academy operations, student enrollments, academic courses, class scheduling, attendance tracking, fee collection, expenses, audit trails, and isolated tenant branding.

---

## Brand Identity & Logos
- **Primary Color**: Navy Blue (`#13294B` / `#1E3A8A`) and Pure White (`#FFFFFF`)
- **Favicon & Symbol**: Standalone ACADEX triangle emblem (`/favicon.png`)
- **Main Brand Logo**: Full ACADEX Logo with wordmark and tagline (`/logo_acadex.png`)

---

## Core Capabilities
- **Multi-Tenant SaaS**: Complete isolation between academies, customized subdomains, and role-based permissions (Owner, Admin, Staff).
- **Admissions & Enrolment**: Public admissions intake, inquiry status pipeline, and 1-click student conversion.
- **Academic Management**: Courses, batches, session timetable with real-time teacher conflict detection.
- **Attendance**: Daily session recording, student attendance logs, and auto-lock historical records.
- **Financial Accounting**: Tuition assignments, custom fee periods, payment receipts, payment adjustments, expense tracking, and ledgers.
- **Automated Email Notifications**:
  - Academy Onboarding Invitations with secure single-use tokens
  - Registration confirmation emails sent immediately upon applicant setup
  - Activation confirmation emails sent upon Super Admin approval
  - Super Admin pending approval alerts
  - Live SMTP transport via Gmail / Google Workspace App Password

---

## Local Development
1. Install dependencies:
   ```bash
   npm install
   ```
2. Start the development server:
   ```bash
   npm run dev
   ```
3. Open `http://localhost:3000` in your browser.

### Default Super Admin Credentials
- **Email / Username**: `nizamit450@gmail.com` *(or `admin`)*
- **Password**: `Admin@1234`
- **Subdomain**: *Leave blank*

---

## Production Deployment (Vercel)
The repository is pre-configured with `vercel.json` for serverless API routing (`api/index.ts`) and Vite static single-page application hosting (`dist/`).

### Required Environment Variables on Vercel
- `APP_URL`: Your live domain (e.g. `https://acadex.vercel.app`)
- `ADMIN_EMAIL`: `nizamit450@gmail.com`
- `DATABASE_URL`: Your Neon / PostgreSQL connection string
- `SMTP_HOST`: `smtp.gmail.com`
- `SMTP_PORT`: `465`
- `SMTP_USER`: `nizamit450@gmail.com`
- `SMTP_PASS`: Your 16-character Google App Password
- `SMTP_FROM`: `nizamit450@gmail.com`

---

## License & Credits
Developed by **The Digital Studio**. All rights reserved.
