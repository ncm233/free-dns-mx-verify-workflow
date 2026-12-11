# Free DNS MX Email Verification Workflow

Zero-cost, zero-dependency local email domain MX verifier (Node.js >= 18).

## Quick Start

```powershell
.\RUN_MX_VERIFY_WORKFLOW.ps1 -InputFile ".\sample_emails.csv"
```

Or run Node.js directly (Windows / macOS / Linux):

```bash
node ./scripts/verify_emails_mx.mjs --input=./sample_emails.csv --out-dir=./outputs/mx-verify --concurrency=15 --timeout=3500
```

## Outputs
- `*_mx_valid.csv` / `*_mx_valid.json`: Emails whose domain has valid MX records
- `*_mx_invalid.csv`: Rejected emails with reason (`invalid_syntax`, `no_mx_record`, `null_mx`, `mx_timeout`, `dns_*`)
- `*_mx_summary.json`: Summary stats and pass rate
