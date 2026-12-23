#!/bin/bash
# Double-click to run the Expense Tracker. Data is saved to data/expenses.xlsx
cd "$(dirname "$0")"
( sleep 1; open "http://localhost:8080" ) &
python3 server.py
