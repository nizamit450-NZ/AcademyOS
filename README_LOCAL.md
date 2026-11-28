# The One Solutions — AcademyOS

**AcademyOS** is a multi-tenant Academy Management SaaS Platform designed for managing academy operations, admissions, students, teachers, batches, courses, attendance, fees, expenses, custom branding, and tenant governance.

---

## 🚀 Quick Start (One-Click Launch)

To start the application, simply double-click either:
- **`start.bat`**: Launches the development server with live reload and automatically opens `http://localhost:3000` in your browser.
- **`start-production.bat`**: Launches the optimized production build.

Alternatively, from PowerShell or Command Prompt in this folder:
```bash
npm run dev
```

---

## 🔑 Login Credentials

When the browser opens at `http://localhost:3000`, log in with the pre-configured Super Admin account:

- **Username / Identifier:** `admin` (or `almapk08@gmail.com`)
- **Password:** `Admin@1234`
- **Subdomain:** *(leave blank for Super Admin)*

---

## 🛠 Features & Capabilities

1. **Super Admin Dashboard**:
   - Manage tenant academies and subscriptions (Starter, Growth, Enterprise).
   - Review pending onboarding invitations and approve tenant registrations.
   - Configure global platform settings, support emails, and OAuth.

2. **Academy Management (Tenant Workspaces)**:
   - **Admissions**: Pipeline for prospective students and enrollment tracking.
   - **Academic Operations**: Students, Teachers, Courses, Batches, and Timetables.
   - **Daily Attendance**: Mark and track student and staff attendance.
   - **Fees & Payments**: Issue receipts, track dues, log collections, and export CSVs.
   - **Expense Tracking**: Categorize academy operating costs.
   - **Reports & Analytics**: Visual charts and operational summaries.
   - **White-label Branding & Settings**: Custom logo, colors, subdomains, and contact information.

3. **Gemini AI Integration**:
   - Built-in capabilities using `@google/genai`.
   - Add your Gemini API key in `.env` under `GEMINI_API_KEY` to enable AI features.

---

## ⚙️ Configuration (`.env`)

The configuration file is located at `.env`:
- `PORT`: Server port (default: `3000`)
- `APP_URL`: Base URL (default: `http://localhost:3000`)
- `DATABASE_PATH`: SQLite database file path (default: `./data/academyos.db`)
- `GEMINI_API_KEY`: *(Optional)* Your Google Gemini API key
- `SMTP_*`: *(Optional)* Credentials for live tenant email invitations
- `VITE_GOOGLE_OAUTH_CLIENT_ID`: *(Optional)* Google OAuth Client ID if you want Google Sign-In enabled
