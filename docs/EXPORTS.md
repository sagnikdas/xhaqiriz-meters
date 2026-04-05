# Exports (Excel / PDF)

## Manager workflow

1. Create a **reading window** for the month (`POST /v1/reading-windows`).
2. After field capture (or void/recapture), download:
   - **Excel**: `GET /v1/exports/readings.xlsx?reading_window_id=<uuid>`  
   - **PDF**: `GET /v1/exports/readings.pdf?reading_window_id=<uuid>`  
3. Both require `society_admin` or `auditor` JWT.

## Excel columns

Reading ID, window label, building, zone, meter label, meter public ID (QR), type, reading value, device capture time, server receive time, captured by name/email, status, integrity flags.

## PDF

One line per reading (building / zone / meter / type / value / status / captured-by / device time). For large societies, prefer Excel; PDF is a lightweight summary.

## Voided rows

Exports include **all** rows for the window (including `voided`). Filter in Excel if you only want `final`, or extend the API with `?status=final` later.
