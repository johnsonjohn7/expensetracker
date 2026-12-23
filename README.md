# Matrix Expense Tracker

Personal expense tracker website for your own use. Everything is saved to **`data/expenses.xlsx`** in this folder.
No login and no cloud. Works on a laptop and on a phone on the same Wi-Fi.

## Run it
- **Mac:** double-click `start.command`, or run `python3 server.py` in this folder.
  It opens http://localhost:8080. Keep the Terminal window open while you use the site.
- **Phone (same Wi-Fi):** open the "Phone" address that the Terminal window shows (e.g. `http://192.168.x.x:8080`).
  The phone saves to the same Excel file on your Mac.
- Needs only Python 3, which is already on macOS. Nothing to install.

## The Excel file
- `data/expenses.xlsx` has the sheets Transactions, Banks, Budgets, Goals and Settings. It's created on first run.
- You can open it in Excel or Numbers and even add rows there (date, description, amount, type).
  Close the file, return to the browser tab, and the site loads the changes.
- If the file and the site are both edited at once, the site asks which version to keep.
- Daily backups are kept in `data/backups/` (last 30 days). Settings also has a "Download a copy" button.
- Anyone on your Wi-Fi who knows the address can open the site, so use it on your home network.

## Features
- Dashboard: net worth, spend vs income, month-end projection, next-month forecast, no-spend streak, budget alerts
- Quick add (the **+** button or the **N** key), with automatic categories that learn from your corrections
- Statement import: CSV / XLS / XLSX / PDF (including password-protected PDFs), duplicate detection, bulk recategorising
- Bank, card, wallet and loan balances with net worth
- Budgets per category, with "suggest budgets" based on your history
- Insights: forecasts (Holt smoothing plus weighted average), category forecasts, recurring payment detection,
  unusual-spend alerts, 50/30/20 check, personalised advice to cut expenses
- Optional AI advisor using Google's **free** Gemini API key (only totals are sent, never descriptions)
- Investments & gold: stocks (Yahoo Finance prices, unofficial, ~15 min delay), mutual funds (official AMFI NAV, daily), gold in grams by purity (estimated rate or your own), profit/loss, allocation, gram/value targets, included in net worth
- Credit cards: limit, % of limit used, due-date alerts, and a "Pay bill" button that isn't counted as spending twice
- Savings: goals, emergency-fund meter, savings growth calculator, 52-week challenge, savings ideas
- CSV export, JSON backup/restore, works offline, accessible (keyboard, screen-reader labels, reduced motion)

## Libraries (bundled in `vendor/`, MIT/Apache licensed)
Chart.js 4.4.4, SheetJS 0.20.3, pdf.js 3.11.174. The server (`server.py`) uses only the Python standard library.
