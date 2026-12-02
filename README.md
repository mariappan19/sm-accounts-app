# SM Accounts app

The SM Technologies office app for expense claims and approvals. It saves straight into the **Office_Accounts_Master_2026** Google Sheet.

- `docs/` is the app itself. GitHub Pages publishes it at https://mariappan19.github.io/sm-accounts-app/.
- The backend (`Code.gs`) runs inside the Google Sheet under **Extensions → Apps Script**. It is kept out of this public repository.
- `test/` holds local tests that run the backend code against a copy of the sheet's layout.

## Roles

| | Staff | Team Lead | Manager | Admin |
|---|---|---|---|---|
| Submit claims with receipt photos | Yes | Yes | Yes | Yes |
| See claims | Own | Own department | All | All |
| Approve claims | No | Own department, up to the limit (₹5,000) | Any amount | Any amount |
| Mark reimbursed | No | No | Yes | Yes |
| Company balances, add company transactions | No | No | Yes | Yes |
| Add people, reset PINs, change the limit | No | No | No | Yes |

**How a claim moves:**
1. Staff submit a claim, and it goes to their department's Team Lead.
   - If the department has no active Team Lead, it goes to a Manager.
   - Claims from Team Leads, Managers and Admins go to a Manager. Nobody can approve their own claim.
2. The Team Lead approves it. If the amount is above the limit, it then goes to a Manager for final approval.
3. Once approved, the claim is written into **Transactions**, so the Dashboard, Credit_Card and Reconciliation tabs include it.
   - **Own money:** the Transactions row stays *Pending*, and shows on the Dashboard as Accounts Payable until a Manager marks it reimbursed. Then it changes to *Paid*.
   - **Company card:** the row is *Pending* until the card bill is paid, the same as other card spends.
   - **Company UPI, debit card or cash:** the row is *Paid* straight away.

## Tabs the backend creates in the sheet

| Tab | What it holds |
|---|---|
| `Users` | User ID, name, role, department, email, whether they can sign in, and a hashed PIN |
| `Claims` | Every claim and its current status, approvers, Txn ID and reimbursement |
| `Audit_Log` | Every action: who did it, when, and who was notified |
| `App_Config` | `LEAD_LIMIT` (₹5,000) and `EMAIL_ALERTS` (Yes/No) |

Edit people from the app's **People** tab, not by typing in `Users`: PINs are stored hashed. Departments come from the Department list in **Settings_&_Lists**.

## Rules that keep the sheet correct

- Don't delete or re-sort rows in **Transactions**, **Claims** or **Audit_Log**.
- Don't rename these tabs or move their columns.
- To remove someone, untick **Can sign in** on their profile. That signs them out on every phone.
