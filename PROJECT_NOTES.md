# Project Notes: Matrix Expense Tracker

_Created: 2026-12-23_

## What it is
A personal expense-tracking website. No login: everything is saved to **`data/expenses.xlsx`** in this folder.
A small Python server (`server.py`, standard library only) serves the site and reads and writes the Excel file.
It works on the laptop and on a phone on the same Wi-Fi, and both save to the same file. Colours are black and Matrix green.

## History
- Investments & gold added on 2026-12-23 (manual entry; no broker import yet).
- 2026-12-23: built with Google sign-in and Google Sheets storage. The same day, the user chose to remove Google
  and use a local Excel file instead, because the site is for personal use only.

## How to run
- Double-click `start.command`, or run `python3 server.py`. Keep the Terminal window open.
- Laptop: http://localhost:8080. Phone: the "Phone" address that the Terminal window shows.

## Data
- `data/expenses.xlsx` has the sheets Transactions, Banks, Budgets, Goals and Settings.
- Rows can be added in Excel. The site picks them up when you return to the tab.
- If the file and the site are both edited at once, the site asks which version to keep.
- Daily backups go to `data/backups/` (30 kept).
- The Gemini API key and the animation setting are stored only in the browser, never in the file.

## Features
- **Daily expenses:** quick add with the + button or the N key. Categories are guessed from the description and learn from your corrections. Search, filters and CSV export.
- **Statement upload:** CSV, XLS, XLSX and PDF, including password-protected PDFs. You see a preview first, duplicates are flagged and skipped, and files never leave your device.
- **Banks and balances:** savings and current accounts, cards, wallets, cash and loans, with a total net worth.
- **Analysis and prediction (free, runs in your browser):**
  - next month's spending with a likely range (a smoothing model blended with a weighted 3-month average)
  - a month-end estimate and a forecast per category
  - detection of repeat payments such as subscriptions
  - alerts for unusual spends
  - a check against the 50/30/20 rule: half on needs, 30% on wants, 20% saved
- **Credit cards:** credit limit, statement and due days, % of limit used, due-date alerts on the dashboard, and a "Pay bill" button that records a bank-to-card transfer that isn't counted as spending again. Card bill payments in imported statements are detected automatically. Adding a transaction can update the account balance (on a card it adds to the amount owed). Spending is shown per account and card.
- **Investments & gold:** a Holdings sheet in the Excel file.
  - Stocks: Yahoo prices (unofficial, ~15 min delay). Mutual funds: official AMFI NAV, searchable by name.
  - Gold: grams by purity (24K/22K/18K) and form. The rate is estimated from the international price × USD-INR + a premium (default 9%), or you enter your own.
  - Gold targets in grams and/or ₹, with the monthly amount needed.
  - Prices refresh at most hourly, or with the Refresh button, and fall back to the manual/last price.
  - Totals are included in net worth, and the advice covers concentration and gold share.
- **Advice:** tips based on your own numbers, each with an estimated monthly saving.
- **AI advisor (optional):** uses Google's free Gemini model with your own key, set in Settings. It sends only monthly totals per category.
- **Savings:** goals with progress, an emergency-fund meter, a savings growth calculator, a 52-week savings challenge and 16 savings ideas.
- **Extras:** budgets per category with "Suggest budgets", a no-spend streak, JSON backup and restore, offline use, and accessibility support (keyboard use, screen-reader labels, an option to turn the animation off).

## Files
| Path | Purpose |
|---|---|
| `server.py` | Local server: serves the site, saves `data/expenses.xlsx`, keeps backups, fetches AMFI NAVs and Yahoo prices |
| `start.command` | Double-click launcher (Mac) |
| `index.html` | Page layout and icons |
| `css/style.css` | Matrix-green styling for phone and laptop |
| `js/config.js` | Default currency and locale |
| `js/store.js` | Data model and reading/writing the Excel file |
| `js/analytics.js` | Forecasts, advice, credit card tracking, auto-category rules |
| `js/parser.js` | Reading CSV, Excel and PDF statements |
| `js/invest.js` | Investments and gold: holdings, price refresh, gold rate and targets |
| `js/app.js` | Screens, forms, charts, upload, savings tools and the AI advisor |
| `sw.js`, `manifest.json`, `icons/` | Offline use and installing as an app |
| `vendor/` | Chart.js 4.4.4, SheetJS 0.20.3 and pdf.js 3.11.174 |
| `data/` | expenses.xlsx and backups/ (your data) |

## Open questions
1. **Currency:** the default is ₹ INR. Confirm it, or change it in Settings.
2. **Banks:** which banks are used? A sample statement with the numbers removed would help tune the PDF reading for that format.
3. **Access from outside home Wi-Fi:** not set up. The site only works while the Mac is on and the server is running.

## Data lives in the Excel file, not in the code (Dec 2026)
- **Lists sheet** (`list | value | detail | type`) holds every list the app uses:
  - `Expense category`: detail = Need / Want / Not spending
  - `Income category`: detail "Not income" excludes it (e.g. Transfers)
  - `Account purpose`, `Account type`, `Bank name`, `Gold form`
  - `Gold purity`: detail = fineness, e.g. 22K → 0.916
  - `Keyword rule`: value = category, detail = regex pattern, type = income/expense/blank
  - `Learned rule`: value = category, detail = merchant
- **Settings sheet** has one row per field: `salary.*`, `gold.*`, `currency`, `emergencyAcc`.
- `salary.forNextMonth = true`: a salary received on or after `salary.salaryDay` counts as next month's income.
- Pay cycles: `cycle.mode = salary` (with `salary.salaryDay`) makes `Cycle` in analytics.js group by pay cycle. The cycle start is the recorded salary within ±12 days of the expected date. Otherwise it is the expected date, moved earlier past Sat/Sun and `Holiday` list rows. A cycle's key is the month of start + 15 days. A salary's `periodStart`/`periodEnd` override it. `periodKey(date)` replaces `monthKey` for stats. Bills, loans and net worth stay on calendar months.
- A file without a Lists sheet is filled from `templates/expenses-template.xlsx`. Old JSON settings are converted automatically.
- Sheets and columns the app doesn't know are kept when saving. An outdated page reloads instead of saving.

## Bills, loans, net worth history (Dec 2026), in js/plans.js
- **Bills sheet:** fixed monthly bills, added to Transactions automatically on their day.
  - `source = bill:<id>:<YYYY-MM>`. Setting `bills.lastPosted` makes sure a deleted entry is not re-added.
  - `startMonth` / `endMonth` limit the months; `active` = no pauses a bill.
  - `adjustBalance` = yes also takes the amount off the account balance.
  - A bill linked to a loan (`loan` = loan name) lowers that loan's outstanding: EMI minus one month's interest.
- **Loans sheet:** months left and interest left. The lender's `endDate` wins over the calculated payoff.
- **NetWorth sheet:** one row per month (cash, investments, card debt, loans, net worth), kept current on every save. Loans count as debt.
- New "Bills & Loans" page; next-7-days bills panel on the Dashboard; net worth history on Insights.
- `Payment method` list moved to the Lists sheet.
- **server.py** refuses (412) any save that would remove a sheet or column the file already has, even with X-Force. This blocks old browser tabs, which twice wiped the account labels.

## Friends: lent and owed (js/people.js)
- Debts sheet: id, date, person, kind, amount, description, account, txId, notes. The kind is one of:
  - `paid`: they paid for me. An expense with account `Paid by <name>`; no bank balance changes.
  - `borrowed`: income into an account, as Transfers.
  - `lent`: expense from an account, as Transfers.
  - `repaid`: expense from an account, as Transfers.
  - `received`: income into an account, as Transfers.
  - `gift`: they spent on me and nothing is owed. Only the Debts row is saved, with sign 0 and its category. It has no transaction, isn't spending, and doesn't touch net worth. It shows as "Spent on me" per person.
- Balance per person = sum of sign × amount. Positive means I owe them. Net worth counts what I owe as debt and what I'm owed as an asset.
- Deleting an entry removes its transaction and reverses the balance change.

## Profile (js/profile.js)
- The Profile sheet holds id, section, field, value and notes. The page saves as you type; Add field adds custom fields.
- Suggested fields come from Lists rows `Profile field` (value = field name, detail = section). A suggested field gets its own Profile row only once it has a value.

## PIN lock (server.py + js/lock.js)
- The server needs a session (`X-Session` header) for /api/data, /api/meta and /api/pin. Get one from `POST /api/unlock {pin}`. The default PIN is 0000 until data/pin.json exists, which holds a PBKDF2 hash.
- With msoffcrypto-tool installed, the file and backups are stored Excel-encrypted with the PIN. The server decrypts the file when serving it and encrypts it on save. The PIN is held in memory only, so after a restart someone has to unlock once.
- The recovery code is shown when the PIN is set. pin.json keeps the PIN encrypted with that code (Fernet). `POST /api/recover {code,new}` re-encrypts everything with the new PIN.
- data/.admin-token is written on start (chmod 600). It lets scripts on localhost use the API, but only while the server is unlocked.
- The client sends the token with every `api/` call through a fetch wrapper; a 401 shows the PIN screen. It also locks after `security.autoLockMin` minutes in the background (Settings sheet, default 5).

## AI quick add (js/quickadd.js)
- A ✦ button next to Profile at the bottom-left of the sidebar. It shows only once a Gemini key is saved in Settings.
- Tapping it opens a small popup. You type a sentence or paste a bank SMS and press Submit (or Enter). Esc closes the popup.
- Gemini returns one entry: an expense, income, transfer or Friends entry. The matching form opens filled in, and nothing is saved until you tap Save.
- Sent to Google: the typed text, today's date, and the names of your accounts, categories and friends. Balances, Profile and other data are not sent.
- Ask mode: a question (it starts with what, list, how and so on, or ends with ?) is answered from your data in the same popup, with follow-ups. For a question it also sends the last 12 months of transactions (each tagged with its pay-cycle month), bills, loans, account balances, budgets, goals, holdings and friends' balances. Profile, the PIN and settings are never sent.
- Chat window: message bubbles, a typing indicator, starter suggestions and New chat. The conversation stays until reload. An entry shows as a card with Save (saves straight away, same as the forms, balance included), Edit (opens the filled form) or Cancel. Save is hidden while something is missing, such as the account for a repayment.
- Model: APP_CONFIG.GEMINI_MODEL (gemini-3.5-flash-lite), unless one is set in Settings → AI.

## Bill frequency (js/plans.js)
- Bills sheet `repeat` column: blank or Monthly, Quarterly, Half-yearly, Yearly, One-time. It counts from `startMonth` (for One-time, the only month).
- `endMonth` is the expiry date (YYYY-MM-DD). Older rows that hold YYYY-MM mean the end of that month. Blank means no expiry. The form asks Ends: No expiry / Expires on.
- Monthly totals spread repeating bills (yearly ÷ 12, and so on) and leave One-time bills out. Loan EMIs come only from monthly bills.
