# Data trial: sources, throughput, master list, tables, methods

Throwaway trial on GitHub Actions (public repo, no secrets, no Cloudflare, no model calls). Nothing here is merged. Numbers below were measured by the workflow runs on branch `trial/data`.

Latest published market day: **2026-11-30**. Price history in the trial: 2025-10-28 to 2026-11-30 (268 trading days, 874174 rows, 3997 NSE symbols).

## 1. Universe

- Stocks: top **500** NSE symbols (series EQ/BE/BZ) by 6-month average traded value over 125 days; #1 = Rs 2,551 crore a day, #500 = Rs 48.7 crore a day. 20 lack an ISIN in EQUITY_L.
- Funds: 14486 schemes in NAVAll from 56 fund houses; plans {'other': 5704, 'regular': 4401, 'direct': 4381}. Proving set: 100 funds in 20 equity/hybrid categories. Basis: top 5 by average AUM (AMFI F5), direct-growth plan, per category.

## 2. Per-source results

Request counts, bytes and latencies come from the fetch logs. `kb/file` is the mean size of an OK response. `wall` is the slowest shard's finish time for that stage. 404 is a normal answer for weekends, holidays and not-yet-published days.

| stage_source | requests | ok | s404 | s403 | s429 | s5xx | conn_err | stub | mb | kb_per_file | p50 | p95 | wall_s | raw_files_gz_mb_rows |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| daily/B1 | 30 | 27 | 0 | 0 | 0 | 0 | 0 | 3 | 23.66 | 876.4 | 0.49 | 1.22 | 21.8 | 28 files, 7.61 MB gz, 143727 rows |
| daily/N1 | 286 | 285 | 1 | 0 | 0 | 0 | 0 | 0 | 105.6 | 370.5 | 0.29 | 0.42 | 20.8 | 286 files, 37.6 MB gz, 933645 rows |
| daily/N16 | 60 | 54 | 6 | 0 | 0 | 0 | 0 | 0 | 6.96 | 128.8 | 0.31 | 0.5 | 22.0 | 55 files, 3.19 MB gz, 190044 rows |
| daily/N2 | 60 | 54 | 6 | 0 | 0 | 0 | 0 | 0 | 11.19 | 207.2 | 0.27 | 0.37 | 21.5 | 55 files, 11.4 MB gz, 35073407 rows |
| daily/N3 | 286 | 268 | 18 | 0 | 0 | 0 | 0 | 0 | 167.67 | 625.6 | 0.31 | 0.45 | 21.4 | 805 files, 30.56 MB gz, 3462605 rows |
| daily/N4 | 286 | 268 | 18 | 0 | 0 | 0 | 0 | 0 | 4.38 | 16.3 | 0.3 | 0.46 | 21.5 | 269 files, 1.87 MB gz, 41536 rows |
| daily/N5 | 60 | 55 | 5 | 0 | 0 | 0 | 0 | 0 | 17.79 | 323.5 | 0.57 | 1.96 | 22.1 | 56 files, 4.27 MB gz, 332982 rows |
| daily/N6 | 60 | 54 | 6 | 0 | 0 | 0 | 0 | 0 | 16.32 | 302.3 | 0.35 | 1.31 | 22.2 | 55 files, 4.98 MB gz, 275424 rows |
| latest-arch/B1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.9 | 898.1 | 0.51 | 0.51 | 3.8 | 28 files, 7.61 MB gz, 143727 rows |
| latest-arch/B2 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 2.84 | 2840.6 | 0.25 | 0.25 | 3.5 | 1 files, 0.15 MB gz, 1 rows |
| latest-arch/B4 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.0 | 2.8 | 0.03 | 0.03 | 3.2 | 1 files, 0.0 MB gz, 1 rows |
| latest-arch/F1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 1.53 | 1534.1 | 2.49 | 2.49 | 8.1 | 1 files, 0.26 MB gz, 18314 rows |
| latest-arch/F3 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 4.14 | 4138.2 | 5.24 | 5.24 | 13.8 | 1 files, 0.34 MB gz, 16560 rows |
| latest-arch/F4 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 4.55 | 4546.3 | 33.37 | 33.37 | 76.5 | 1 files, 4.55 MB gz, 1 rows |
| latest-arch/F5 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.0 | 1.1 | 1.19 | 1.19 | 11.0 | 7 files, 0.97 MB gz, 6817 rows |
| latest-arch/F5q | 8 | 6 | 0 | 0 | 0 | 0 | 0 | 0 | 12.58 | 2097.0 | 12.45 | 22.01 | 129.6 |  |
| latest-arch/F6l | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 11.24 | 11239.4 | 2.12 | 2.12 | 7.6 |  |
| latest-arch/N1 | 2 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0.41 | 407.8 | 0.03 | 0.03 | 0.8 | 286 files, 37.6 MB gz, 933645 rows |
| latest-arch/N10b | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.01 | 14.5 | 0.02 | 0.02 | 2.5 |  |
| latest-arch/N10k | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.0 | 3.4 | 0.04 | 0.04 | 2.6 |  |
| latest-arch/N11 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.24 | 242.2 | 0.35 | 0.35 | 2.8 | 1 files, 0.08 MB gz, 3887 rows |
| latest-arch/N12b | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.63 | 629.3 | 1.31 | 1.31 | 3.4 | 1 files, 0.12 MB gz, 25190 rows |
| latest-arch/N13 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 1.17 | 1168.0 | 0.26 | 0.26 | 3.1 | 1 files, 1.17 MB gz, 6752893 rows |
| latest-arch/N14 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.05 | 48.8 | 0.03 | 0.03 | 0.9 | 1 files, 0.0 MB gz, 226 rows |
| latest-arch/N15 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.0 | 0.1 | 0.69 | 0.69 | 2.3 | 1 files, 0.0 MB gz, 3 rows |
| latest-arch/N16 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.13 | 133.6 | 0.29 | 0.29 | 2.6 | 55 files, 3.19 MB gz, 190044 rows |
| latest-arch/N17 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.0 | 0.4 | 0.28 | 0.28 | 2.8 | 1 files, 0.0 MB gz, 11 rows |
| latest-arch/N19 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.0 | 1.0 | 0.28 | 0.28 | 3.1 | 2 files, 0.0 MB gz, 14 rows |
| latest-arch/N19v | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.0 | 1.0 | 0.28 | 0.28 | 3.1 |  |
| latest-arch/N2 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.21 | 211.6 | 0.07 | 0.07 | 1.2 | 55 files, 11.4 MB gz, 35073407 rows |
| latest-arch/N21 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.04 | 40.8 | 0.24 | 0.24 | 3.3 | 1 files, 0.01 MB gz, 230 rows |
| latest-arch/N23 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.63 | 633.9 | 0.55 | 0.55 | 3.9 | 1 files, 0.11 MB gz, 3713 rows |
| latest-arch/N3 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.67 | 671.4 | 0.29 | 0.29 | 1.7 | 805 files, 30.56 MB gz, 3462605 rows |
| latest-arch/N4 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.02 | 17.9 | 0.32 | 0.32 | 2.8 | 269 files, 1.87 MB gz, 41536 rows |
| latest-arch/N5 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.33 | 325.7 | 1.64 | 1.64 | 4.7 | 56 files, 4.27 MB gz, 332982 rows |
| latest-arch/N6 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.31 | 309.6 | 0.59 | 0.59 | 2.7 | 55 files, 4.98 MB gz, 275424 rows |
| latest-arch/N7 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.18 | 177.2 | 0.26 | 0.26 | 1.1 | 2 files, 0.04 MB gz, 3644 rows |
| latest-arch/N7b | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.0 | 1.0 | 0.3 | 0.3 | 1.4 |  |
| latest-arch/N8 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.19 | 186.5 | 0.02 | 0.02 | 0.6 | 2 files, 0.08 MB gz, 3224 rows |
| latest-arch/N8s | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.04 | 40.4 | 1.46 | 1.46 | 3.4 |  |
| latest-arch/N9 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.03 | 32.8 | 0.04 | 0.04 | 0.6 | 5 files, 0.04 MB gz, 1709 rows |
| latest-arch/N9a | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.0 | 3.3 | 0.03 | 0.03 | 0.6 |  |
| latest-arch/N9b | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.01 | 9.8 | 0.04 | 0.04 | 0.6 |  |
| latest-arch/N9c | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.02 | 16.5 | 0.23 | 0.23 | 1.0 |  |
| latest-arch/N9t | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.05 | 49.2 | 0.28 | 0.28 | 1.1 |  |
| latest-arch/O1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.0 | 0.1 | 0.08 | 0.08 | 3.5 | 1 files, 0.0 MB gz, 1 rows |
| latest-arch/O2 | 5 | 0 | 0 | 0 | 4 | 0 | 0 | 0 | 0.0 | 0.0 |  |  | 124.1 |  |
| latest-arch/W1a | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.04 | 43.1 | 0.23 | 0.23 | 3.9 |  |
| latest-arch/W1b | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.04 | 38.7 | 0.07 | 0.07 | 3.8 |  |
| latest-arch/W1c | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.06 | 55.0 | 0.11 | 0.11 | 4.0 |  |
| latest-arch/W1d | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.05 | 48.0 | 0.08 | 0.08 | 4.0 |  |
| latest-arch/W1e | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.0 | 5.0 | 0.28 | 0.28 | 4.5 |  |
| latest-arch/W2 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.16 | 161.4 | 0.41 | 0.41 | 5.0 | 1 files, 0.03 MB gz, 1 rows |
| latest-json/X10 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.26 | 255.7 | 0.38 | 0.38 | 127.3 | 1 files, 0.01 MB gz, 225 rows |
| latest-json/X11 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.06 | 59.9 | 0.32 | 0.32 | 188.6 | 1 files, 0.01 MB gz, 132 rows |
| latest-json/X12 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.0 | 1.2 | 0.29 | 0.29 | 134.8 | 1 files, 0.0 MB gz, 3 rows |
| latest-json/X12b | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.0 | 0.6 | 0.28 | 0.28 | 135.9 | 1 files, 0.0 MB gz, 2 rows |
| latest-json/X13 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.11 | 114.6 | 0.02 | 0.02 | 131.0 | 1 files, 0.02 MB gz, 139 rows |
| latest-json/X14 | 13 | 13 | 0 | 0 | 0 | 0 | 0 | 0 | 4.07 | 312.9 | 0.4 | 0.53 | 183.3 | 13 files, 0.48 MB gz, 3529 rows |
| latest-json/X16 | 12 | 12 | 0 | 0 | 0 | 0 | 0 | 0 | 5.11 | 426.2 | 0.47 | 0.87 | 182.1 | 12 files, 0.48 MB gz, 2972 rows |
| latest-json/X18 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.06 | 56.1 | 0.36 | 0.36 | 137.2 | 1 files, 0.01 MB gz, 24 rows |
| latest-json/X2 | 5 | 5 | 0 | 0 | 0 | 0 | 0 | 0 | 2.85 | 570.4 | 0.42 | 1.18 | 187.7 | 5 files, 0.43 MB gz, 2698 rows |
| latest-json/X3 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.97 | 973.3 | 0.95 | 0.95 | 127.4 | 1 files, 0.13 MB gz, 1556 rows |
| latest-json/X4 | 14 | 14 | 0 | 0 | 0 | 0 | 0 | 0 | 0.71 | 50.8 | 0.42 | 0.51 | 157.0 | 14 files, 0.08 MB gz, 2338 rows |
| latest-json/X5 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.01 | 5.6 | 0.29 | 0.29 | 133.7 | 1 files, 0.0 MB gz, 20 rows |
| latest-json/X6 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.04 | 35.7 | 0.29 | 0.29 | 132.6 | 1 files, 0.0 MB gz, 24 rows |
| latest-json/X7 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.04 | 42.1 | 0.35 | 0.35 | 128.4 | 1 files, 0.0 MB gz, 1 rows |
| latest-json/X7g | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.02 | 19.0 | 0.3 | 0.3 | 129.4 | 1 files, 0.0 MB gz, 76 rows |
| latest-json/X8 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0.0 | 0.2 | 0.27 | 0.27 | 130.4 | 1 files, 0.0 MB gz, 2 rows |
| latest-json/X9 | 2 | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0.74 | 371.6 | 1.45 | 1.94 | 142.7 | 2 files, 0.15 MB gz, 529 rows |
| mfapi/F6 | 100 | 100 | 0 | 0 | 0 | 0 | 0 | 0 | 11.48 | 114.8 | 0.24 | 0.26 | 8.9 | 1 files, 0.81 MB gz, 38083 rows |
| nav/F2 | 5 | 5 | 0 | 0 | 0 | 0 | 0 | 0 | 355.24 | 71048.5 | 41.31 | 57.18 | 147.8 | 5 files, 18.21 MB gz, 2696814 rows |
| xbrl-files/N12 | 1986 | 1902 | 0 | 34 | 0 | 0 | 0 | 0 | 98.4 | 51.7 | 0.28 | 0.42 | 350.2 | 1902 files, 9.77 MB gz, 1902 rows |
| xbrl-idx/X1 | 1000 | 1000 | 0 | 0 | 0 | 0 | 0 | 0 | 35.21 | 35.2 | 0.45 | 0.62 | 120.3 | 1000 files, 2.65 MB gz, 45743 rows |


Raw storage by source (what was saved, gzip):

| source | files | gz_mb | raw_mb | rows |
|---|---|---|---|---|
| B1 | 28 | 7.61 | 24.56 | 143727 |
| B2 | 1 | 0.15 | 2.84 | 1 |
| B4 | 1 | 0.0 | 0.0 | 1 |
| F1 | 1 | 0.26 | 1.53 | 18314 |
| F2 | 5 | 18.21 | 355.24 | 2696814 |
| F3 | 1 | 0.34 | 4.14 | 16560 |
| F4 | 1 | 4.55 | 4.55 | 1 |
| F5 | 7 | 0.97 | 12.58 | 6817 |
| F6 | 1 | 0.81 | 11.24 | 38083 |
| N1 | 286 | 37.6 | 106.0 | 933645 |
| N10 | 2 | 0.0 | 0.02 | 192 |
| N11 | 1 | 0.08 | 0.24 | 3887 |
| N12 | 1902 | 9.77 | 98.4 | 1902 |
| N12b | 1 | 0.12 | 0.63 | 25190 |
| N13 | 1 | 1.17 | 1.17 | 6752893 |
| N14 | 1 | 0.0 | 0.05 | 226 |
| N15 | 1 | 0.0 | 0.0 | 3 |
| N16 | 55 | 3.19 | 7.09 | 190044 |
| N17 | 1 | 0.0 | 0.0 | 11 |
| N19 | 2 | 0.0 | 0.0 | 14 |
| N2 | 55 | 11.4 | 11.4 | 35073407 |
| N21 | 1 | 0.01 | 0.04 | 230 |
| N23 | 1 | 0.11 | 0.63 | 3713 |
| N3 | 805 | 30.56 | 131.07 | 3462605 |
| N4 | 269 | 1.87 | 4.4 | 41536 |
| N5 | 56 | 4.27 | 18.12 | 332982 |
| N6 | 55 | 4.98 | 16.63 | 275424 |
| N7 | 2 | 0.04 | 0.18 | 3644 |
| N8 | 2 | 0.08 | 0.23 | 3224 |
| N9 | 5 | 0.04 | 0.11 | 1709 |
| O1 | 1 | 0.0 | 0.0 | 1 |
| W1 | 5 | 0.04 | 0.19 | 5 |
| W2 | 1 | 0.03 | 0.16 | 1 |
| X1 | 1000 | 2.65 | 35.21 | 45743 |
| X10 | 1 | 0.01 | 0.26 | 225 |
| X11 | 1 | 0.01 | 0.06 | 132 |
| X12 | 1 | 0.0 | 0.0 | 3 |
| X12b | 1 | 0.0 | 0.0 | 2 |
| X13 | 1 | 0.02 | 0.11 | 139 |
| X14 | 13 | 0.48 | 4.07 | 3529 |
| X16 | 12 | 0.48 | 5.11 | 2972 |
| X18 | 1 | 0.01 | 0.06 | 24 |
| X2 | 5 | 0.43 | 2.85 | 2698 |
| X3 | 1 | 0.13 | 0.97 | 1556 |
| X4 | 14 | 0.08 | 0.71 | 2338 |
| X5 | 1 | 0.0 | 0.01 | 20 |
| X6 | 1 | 0.0 | 0.04 | 24 |
| X7 | 1 | 0.0 | 0.04 | 1 |
| X7g | 1 | 0.0 | 0.02 | 76 |
| X8 | 1 | 0.0 | 0.0 | 2 |
| X9 | 2 | 0.15 | 0.74 | 529 |


## 3. Parallel throughput

Each runner repeats a fixed workload (60 archive files, 16 JSON calls) so N runners test N distinct IPs hitting NSE together. A configuration stops at 3 consecutive 403/429/503 answers. Archive = `nsearchives` sec_bhavdata_full dated files from the last ~4 years; JSON = `corporate-announcements` one-day windows (about 600 KB each), no spacing between calls.

| config | endpoint | requests | ok | s404 | s403 | s429 | s5xx | conn_err | wall_s | files_per_s | mb_per_s | p50 | p95 | throttled_shards | first_stop |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1x1 | archives (sec_bhavdata) | 60 | 60 | 0 | 0 | 0 | 0 | 0 | 20.2 | 2.97 | 1.19 | 0.29 | 0.63 | 0 | None |
| 1x1 | NSE JSON API (announcements/day) | 17 | 16 | 0 | 1 | 0 | 0 | 0 | 23.8 | 0.67 | 0.36 | 1.49 | 1.59 | 0 | None |
| 1x4 | archives (sec_bhavdata) | 60 | 60 | 0 | 0 | 0 | 0 | 0 | 3.9 | 15.29 | 6.12 | 0.29 | 0.54 | 0 | None |
| 1x4 | NSE JSON API (announcements/day) | 17 | 16 | 0 | 1 | 0 | 0 | 0 | 7.0 | 2.28 | 1.23 | 1.64 | 1.9 | 0 | None |
| 5x4 | archives (sec_bhavdata) | 300 | 240 | 0 | 6 | 0 | 0 | 0 | 5.9 | 40.5 | 14.63 | 0.28 | 0.86 | 1 | {'at_request': 3, 't': 0.0, 'status': 403, 'key': '24112026'} |
| 5x4 | NSE JSON API (announcements/day) | 85 | 64 | 0 | 11 | 0 | 0 | 0 | 7.1 | 9.06 | 5.36 | 1.6 | 1.84 | 1 | {'at_request': 4, 't': 0.1, 'status': 403, 'key': '18-11-2026'} |
| 20x4 | archives (sec_bhavdata) | 1200 | 1185 | 15 | 0 | 0 | 0 | 0 | 6.8 | 175.34 | 60.12 | 0.32 | 0.63 | 0 | None |
| 20x4 | NSE JSON API (announcements/day) | 340 | 320 | 0 | 20 | 0 | 0 | 0 | 9.0 | 35.43 | 18.27 | 1.69 | 2.86 | 0 | None |


Recommended archive fan-out: **20 runners x 4 threads** is the widest configuration measured without throttling (175.34 files/s, 60.12 MB/s).

Recommended NSE JSON fan-out: **20 runners x 4 threads** is the widest measured without throttling (35.43 calls/s). The daily stages used 1 thread with 1.1 s spacing per runner.

## 4. Full-history rebuild estimate (target: under 1 hour on 20 runners)

Wall minutes if the work is split over 20 runners x 4 threads at the latencies measured above (per-item latency x items / (runners x threads)). Fetch only; add parse/write time below.

| item | items | per_item_s | wall_min_20_runners | note |
|---|---|---|---|---|
| Prices: 20 years of NSE daily files (1 file/day) | 4960 | 0.29 | 0.3 | latency per file measured in the daily stage; 4 threads per runner |
| Prices: 20 years of BSE daily files | 4960 | 0.29 | 0.3 | BSE host throttling not tested at scale |
| Index closes + PR zip (2 more files/day) | 9920 | 0.29 | 0.6 |  |
| Whole-market XBRL: ~190k filings (10 years, quarterly + annual) | 190000 | 0.28 | 11.1 | p50 latency of XBRL file measured in the xbrl stage |
| Results index calls (one per symbol x 2 periods, ~3,800 symbols) | 7600 | 1.1 | 7.0 | NSE JSON polite spacing 1.1 s per runner |
| NAV history since 2006 (81 chunks of 90 days, 3 parallel downloads per runner) | 81 | 88.68 | 2.0 | measured about 71 MB per 90-day chunk now; older chunks are smaller |


Sum if run one after another: **21 minutes**. If the lanes share the 20 runners the total is the same work; the biggest lane is Whole-market XBRL: ~190k filings (10 years, quarterly + annual).

Parse and write time measured in the build jobs (13 months of daily files, one runner): {'master_done': 0.5, 'before_nav': 22.8, 'nav_parsed': 44.3, 'end': 53.1}.

## 5. Master list and cross-checks

```json
{
 "master": {
  "nse_listed": 2640,
  "universe": 500,
  "universe_isin": 480,
  "universe_with_bse_code": 477,
  "universe_with_amfi_code": 0,
  "nse_with_bse_code": 2471,
  "etf_like_isins": 0,
  "amfi_schemes": 14486,
  "amfi_codes_unique": 14486,
  "amfi_isin_missing": 801,
  "universe_symbols_not_in_equity_l": 20,
  "bhav_eq_symbols_latest": 2795,
  "bhav_eq_not_in_equity_l": [
   "ABSL10BANK",
   "ABSLBANETF",
   "ABSLLIQUID",
   "ABSLMSCIN",
   "ABSLNN50ET",
   "ABSLPSE",
   "ALPHA",
   "ALPHAETF",
   "ALPL30IETF",
   "AONEGOLD",
   "AONELIQUID",
   "AONENIFTY",
   "AONESILVER",
   "AONETMMQ50",
   "AONETOTAL"
  ],
  "nifty500_in_my_top500": 368,
  "nifty500_isin_matches_equity_l": 498,
  "universe_with_industry_from_total_market": 429,
  "udiff_isin_differs_from_equity_l": 0,
  "udiff_rows_joined": 2632,
  "bse_ticker_equals_nse_symbol_share": 1.0,
  "added_from_udiff_not_in_equity_l": 376,
  "etf_or_fund_units_with_amfi_code": 361,
  "master_rows": 3016
 },
 "nse_vs_bse": {
  "dual_listed": 2701,
  "within_0_5pct": 2003,
  "within_1pct": 2304,
  "over_5pct": 31,
  "worst": [
   {
    "TckrSymb": "PRAXIS-RE3",
    "nse_close": 0.03,
    "bse_close": 0.36,
    "diff_pct": 1100.0
   },
   {
    "TckrSymb": "SANWARIA",
    "nse_close": 0.18,
    "bse_close": 0.49,
    "diff_pct": 172.22
   },
   {
    "TckrSymb": "SITINET",
    "nse_close": 0.22,
    "bse_close": 0.49,
    "diff_pct": 122.73
   },
   {
    "TckrSymb": "DHARAN",
    "nse_close": 0.12,
    "bse_close": 0.19,
    "diff_pct": 58.33
   },
   {
    "TckrSymb": "FEL",
    "nse_close": 0.31,
    "bse_close": 0.49,
    "diff_pct": 58.06
   },
   {
    "TckrSymb": "APOORVA",
    "nse_close": 24.04,
    "bse_close": 30.79,
    "diff_pct": 28.08
   },
   {
    "TckrSymb": "ANKITMETAL",
    "nse_close": 1.82,
    "bse_close": 2.21,
    "diff_pct": 21.43
   },
   {
    "TckrSymb": "MPDL",
    "nse_close": 24.1,
    "bse_close": 28.38,
    "diff_pct": 17.76
   }
  ],
  "nse_only_isin": 307,
  "bse_only_isin": 2455,
  "universe_dual_listed": 477,
  "universe_within_0_5pct": 393,
  "universe_over_2pct": 8,
  "universe_worst": [
   {
    "TckrSymb": "PHOENIXLTD",
    "nse_close": 2331.6,
    "bse_close": 2260.95,
    "diff_pct": -3.03
   },
   {
    "TckrSymb": "GVT&D",
    "nse_close": 4431.0,
    "bse_close": 4325.1,
    "diff_pct": -2.39
   },
   {
    "TckrSymb": "TVSMOTOR",
    "nse_close": 4613.9,
    "bse_close": 4507.25,
    "diff_pct": -2.31
   },
   {
    "TckrSymb": "ATHERENERG",
    "nse_close": 2002.8,
    "bse_close": 1957.0,
    "diff_pct": -2.29
   },
   {
    "TckrSymb": "PRESTIGE",
    "nse_close": 1891.9,
    "bse_close": 1850.0,
    "diff_pct": -2.21
   }
  ]
 },
 "mcap_check": {
  "rows": 3263,
  "compared": 2430,
  "median_ratio_computed_over_listed": 1.0,
  "within_1pct": 2430,
  "over_5pct": 0,
  "examples": [
   {
    "symbol": "GATECHDVR",
    "computed": 79659675.48,
    "listed": 79659675.5
   },
   {
    "symbol": "HEADSUP",
    "computed": 100917523.13000001,
    "listed": 100917523.15
   },
   {
    "symbol": "ORTINGLOBE",
    "computed": 133680084.48,
    "listed": 133680084.5
   },
   {
    "symbol": "NEXTMEDIA",
    "computed": 189975858.72,
    "listed": 189975858.7
   },
   {
    "symbol": "SGL",
    "computed": 254254409.88,
    "listed": 254254409.9
   },
   {
    "symbol": "AKG",
    "computed": 263110049.27999997,
    "listed": 263110049.3
   }
  ],
  "cols": {
   "issue": "Issue Size",
   "cap": "Market Cap(Rs.)",
   "close": "Close Price/Paid up value(Rs.)"
  }
 },
 "udiff_columns": [
  "TradDt",
  "BizDt",
  "Sgmt",
  "Src",
  "FinInstrmTp",
  "FinInstrmId",
  "ISIN",
  "TckrSymb",
  "SctySrs",
  "XpryDt",
  "FininstrmActlXpryDt",
  "StrkPric",
  "OptnTp",
  "FinInstrmNm",
  "OpnPric",
  "HghPric",
  "LwPric",
  "ClsPric",
  "LastPric",
  "PrvsClsgPric",
  "UndrlygPric",
  "SttlmPric",
  "OpnIntrst",
  "ChngInOpnIntrst",
  "TtlTradgVol",
  "TtlTrfVal",
  "TtlNbOfTxsExctd",
  "SsnId",
  "NewBrdLotQty",
  "Rmks"
 ]
}
```

## 6. Model tables

| table | mb |
|---|---|
| fundamentals.parquet | 0.18 |
| security_master.parquet | 0.25 |
| corporate_actions.parquet | 0.06 |
| pledge.parquet | 0.06 |
| universe.parquet | 0.03 |
| fund_nav.parquet | 11.45 |
| red_flags.parquet | 0.01 |
| fund_master.parquet | 0.74 |
| shareholding.parquet | 0.15 |
| methods.parquet | 0.03 |
| proving_funds.csv | 0.01 |

**corporate_actions**: `{"rows": 2338, "by_kind": {"dividend": 2018, "other": 104, "split": 57, "bonus": 51, "rights": 50, "buyback": 42, "demerger": 16}, "split_bonus_no_factor": 0, "announced_ts_filled": 0, "ex_min": "2025-10-03", "ex_max": "2026-11-30", "unparsed_split_examples": []}`

**fundamentals**: `{"index_rows": 1986, "xml_found": 1902, "parsed": 1902, "parse_fail": 0, "symbols": 392, "eps_basic_filled": 1779, "revenue_filled": 1779, "pat_filled": 1779, "latest_period_end": "2024-12-31", "period_end_counts": {"2023-12": 1, "2024-03": 372, "2024-06": 377, "2024-09": 387, "2024-12": 389}, "announced_ts_filled": 1902, "columns": ["symbol", "isin", "period_end", "period_type", "consolidated", "audited", "announced_ts", "other_income", "tax", "paid_up", "face_value", "borrowings", "assets", "revenue_days", "revenue", "finance_costs", "expenses", "pbt_days", "pbt", "pat_days", "pat", "pat_owners", "eps_basic_days", "eps_basic", "eps_diluted_days", "eps_diluted", "equity", "current_liab"]}`

**shareholding**: `{"rows": 2698, "symbols": 2382, "quarters": {"2026-03": 65, "2026-05": 5, "2026-06": 57, "2026-07": 1, "2026-08": 11, "2026-09": 2442}, "revised_rows": 0}`

**fund_nav**: `{"rows": 2684256, "schemes": 9335, "first": "2025-09-08", "last": "2026-11-30", "schemes_in_navall_missing_history": 5378, "nav_schemes_not_in_master": 227, "zero_or_negative_nav": 32166}`

**mfapi_check**: `{"funds": 100, "ok": 97, "median_rows_mfapi": 3421, "earliest": "2006-04-03", "worst": [{"code": "118955", "rows_amfi": 302, "rows_mfapi": 3423, "first_mfapi": "2013-01-01", "overlap": 301, "max_abs_diff": 0.06694726562500364}, {"code": "119526", "rows_amfi": 302, "rows_mfapi": 3421, "first_mfapi": "2013-01-02", "overlap": 301, "max_abs_diff": 0.06290035400390792}, {"code": "119721", "rows_amfi": 306, "rows_mfapi": 3430, "first_mfapi": "2013-01-02", "overlap": 304, "max_abs_diff": 0.03858330078128347}]}`

## 7. Methods and red flags

**momentum**: `{"computed": 466, "of": 500, "history_first": "2025-10-28", "obs_median": 268, "residual_jumps_over_40pct": 1, "jump_symbols": ["VEDL"], "top5": [{"symbol": "CUPID", "mom_12_1": 3.649, "obs": 268, "start_gap_days": 1.0, "mom_rank_pct": 1.0}, {"symbol": "AEROFLEX", "mom_12_1": 1.92, "obs": 268, "start_gap_days": 1.0, "mom_rank_pct": 0.998}, {"symbol": "SHILPAMED", "mom_12_1": 1.742, "obs": 268, "start_gap_days": 1.0, "mom_rank_pct": 0.996}, {"symbol": "WELCORP", "mom_12_1": 1.716, "obs": 268, "start_gap_days": 1.0, "mom_rank_pct": 0.994}, {"symbol": "SKYGOLD", "mom_12_1": 1.647, "obs": 268, "start_gap_days": 1.0, "mom_rank_pct": 0.991}], "bottom5": [{"symbol": "INOXWIND", "mom_12_1": -0.585, "obs": 268, "start_gap_days": 1.0, "mom_rank_pct": 0.002}, {"symbol": "KPITTECH", "mom_12_1": -0.579, "obs": 268, "start_gap_days": 1.0, "mom_rank_pct": 0.004}, {"symbol": "VEDL", "mom_12_1": -0.554, "obs": 268, "start_gap_days": 1.0, "mom_rank_pct": 0.006}, {"symbol": "SWIGGY", "mom_12_1": -0.546, "obs": 268, "start_gap_days": 1.0, "mom_rank_pct": 0.009}, {"symbol": "RPOWER", "mom_12_1": -0.54, "obs": 268, "start_gap_days": 1.0, "mom_rank_pct": 0.011}]}`

**earnings_yield**: `{"computed": 348, "symbols_with_any_quarter": 390, "of": 500, "by_quarters": {"4": 372, "2": 10, "3": 5, "1": 3}, "median": 0.02452602317192749, "neg_share": 0.046153846153846156, "top5": [{"symbol": "SHAKTIPUMP", "quarters": 4, "ttm_eps": 154.18, "price": 346.15, "earnings_yield": 0.4454, "last_filed": "2025-01-25 12:30:19"}, {"symbol": "ANGELONE", "quarters": 4, "ttm_eps": 151.26, "price": 385.5, "earnings_yield": 0.3924, "last_filed": "2025-01-13 20:50:25"}, {"symbol": "RPOWER", "quarters": 4, "ttm_eps": 5.94, "price": 17.06, "earnings_yield": 0.3482, "last_filed": "2025-02-05 21:28:19"}, {"symbol": "PCJEWELLER", "quarters": 4, "ttm_eps": 4.87, "price": 14.16, "earnings_yield": 0.3439, "last_filed": "2025-02-05 13:56:47"}, {"symbol": "TMPV", "quarters": 4, "ttm_eps": 84.46, "price": 260.85, "earnings_yield": 0.3238, "last_filed": "2025-01-29 17:20:00"}]}`

**red_flags**: `{"universe": 500, "per_rule": {"surveillance_asm_gsm": 31, "pledge_ge_25": 17, "loss_two_quarters": 12}, "any": 55, "share": 0.11, "target_max": 0.1, "rules": "ASM/GSM surveillance list; promoter pledge >=25% of holding; net loss in each of the last 2 quarters"}`

## 8. Issue 7: empty NSE dated windows (results index, insider trades)

| name | status | bytes | rows | toDate_counter | head |
|---|---|---|---|---|---|
| X1 2026-Q1 | 200 | 11060 | 15.0 | {'30-Sep-2024': 4, '31-Dec-2024': 3, '30-Jun-2024': 3, '31-Mar-2023': 2, '31-Dec-2022': 1, '30-Sep-2022': 1} |  |
| X16 2026-Q1 | 200 | 3355197 | 4063.0 |  |  |
| X1 2026-Jun | 200 | 4329 | 6.0 | {'31-Dec-2024': 2, '30-Sep-2024': 2, '30-Jun-2024': 2} |  |
| X16 2026-Jun | 200 | 28 | 0.0 |  | {"acqNameList":[],"data":[]} |
| X1 2026-Jul | 200 | 2321 | 3.0 | {'31-Dec-2024': 2, '31-Mar-2019': 1} |  |
| X16 2026-Jul | 200 | 28 | 0.0 |  | {"acqNameList":[],"data":[]} |
| X1 2026-Aug | 200 | 2287 | 3.0 | {'31-Mar-2021': 2, '30-Jun-2024': 1} |  |
| X16 2026-Aug | 200 | 28 | 0.0 |  | {"acqNameList":[],"data":[]} |
| X1 2026-Sep | 200 | 2 | 0.0 |  | [] |
| X16 2026-Sep | 200 | 28 | 0.0 |  | {"acqNameList":[],"data":[]} |
| X1 2026-Oct | 200 | 2 | 0.0 |  | [] |
| X16 2026-Oct | 200 | 28 | 0.0 |  | {"acqNameList":[],"data":[]} |
| X1 2026-Nov | 200 | 724 | 1.0 | {'30-Jun-2024': 1} |  |
| X16 2026-Nov | 200 | 28 | 0.0 |  | {"acqNameList":[],"data":[]} |
| X1 2026-Aug-Nov | 200 | 3010 | 4.0 | {'30-Jun-2024': 2, '31-Mar-2021': 2} |  |
| X16 2026-Aug-Nov | 200 | 28 | 0.0 |  | {"acqNameList":[],"data":[]} |
| X1 2025-Aug | 200 | 3032 | 4.0 | {'30-Sep-2024': 3, '30-Jun-2024': 1} |  |
| X16 2025-Aug | 200 | 968842 | 1177.0 |  |  |
| X1 2025-Nov | 200 | 23373 | 31.0 | {'31-Mar-2024': 1, '31-Dec-2023': 1, '30-Sep-2023': 1, '30-Jun-2023': 1, '31-Mar-2023': 1, '31-Dec-2022': 1} |  |
| X16 2025-Nov | 200 | 914759 | 1111.0 |  |  |
| X1 2025-Feb | 200 | 1941695 | 2547.0 | {'31-Dec-2024': 2538, '30-Sep-2024': 5, '30-Jun-2024': 3, '31-Mar-2024': 1} |  |
| X16 2025-Feb | 200 | 1151538 | 1398.0 |  |  |
| X1 2024-Nov | 200 | 1832387 | 2401.0 | {'30-Sep-2024': 2338, '30-Jun-2024': 11, '31-Mar-2024': 11, '31-Dec-2023': 7, '30-Sep-2023': 7, '30-Jun-2023': 7} |  |
| X16 2024-Nov | 200 | 1129426 | 1375.0 |  |  |
| X16 2026-Q1 style=iso | 0 | 0 |  |  |  |
| X1 2026-Q1 style=iso | 200 | 33 | 0.0 |  | {"data":[],"msg":"no data found"} |
| X16 2026-Nov style=iso | 0 | 0 |  |  |  |
| X1 2026-Nov style=iso | 200 | 33 | 0.0 |  | {"data":[],"msg":"no data found"} |
| X16 2026-Q1 style=dMy | 0 | 0 |  |  |  |
| X1 2026-Q1 style=dMy | 200 | 33 | 0.0 |  | {"data":[],"msg":"no data found"} |
| X16 2026-Nov style=dMy | 0 | 0 |  |  |  |
| X1 2026-Nov style=dMy | 200 | 33 | 0.0 |  | {"data":[],"msg":"no data found"} |
| X16 2026-Q1 style=dmy_slash | 0 | 0 |  |  |  |
| X1 2026-Q1 style=dmy_slash | 200 | 33 | 0.0 |  | {"data":[],"msg":"no data found"} |
| X16 2026-Nov style=dmy_slash | 0 | 0 |  |  |  |
| X1 2026-Nov style=dmy_slash | 200 | 33 | 0.0 |  | {"data":[],"msg":"no data found"} |
| X1 Nov no period | 200 | 2 | 0.0 |  | [] |
| X1 Nov period=Annual | 200 | 1409 | 2.0 | {'31-Mar-2024': 2} |  |
| X1 Nov period=Half-Yearly | 200 | 2 | 0.0 |  | [] |
| X1 Nov index=sme | 200 | 2 | 0.0 |  | [] |
| X1 Nov symbol=RELIANCE | 200 | 2 | 0.0 |  | [] |
| X1 RELIANCE alltime | 200 | 101555 | 130.0 | {'31-Dec-2015': 4, '30-Sep-2015': 4, '30-Jun-2015': 4, '31-Mar-2016': 4, '31-Dec-2024': 2, '30-Sep-2024': 2} |  |
| X1 TCS alltime | 200 | 124472 | 162.0 | {'31-Mar-2016': 6, '31-Dec-2015': 4, '30-Sep-2015': 4, '30-Jun-2015': 4, '31-Dec-2024': 2, '30-Sep-2024': 2} |  |
| X1 SBIN alltime | 200 | 110304 | 145.0 | {'30-Jun-2016': 4, '31-Mar-2023': 3, '31-Mar-2021': 3, '31-Dec-2024': 2, '30-Sep-2024': 2, '30-Jun-2024': 2} |  |
| X16 Nov symbol=RELIANCE | 200 | 28 | 0.0 |  | {"acqNameList":[],"data":[]} |
| X16 Nov symbol=RELIANCE alltime | 200 | 16486 | 20.0 |  |  |
| X16 undated | 200 | 28 | 0.0 |  | {"acqNameList":[],"data":[]} |
| X16 7d | 200 | 28 | 0.0 |  | {"acqNameList":[],"data":[]} |
| X16 single day 2026-03-10 | 200 | 58790 | 70.0 |  |  |
| X16 single day 2026-11-10 | 200 | 28 | 0.0 |  | {"acqNameList":[],"data":[]} |
| X16 symbol+issuer | 200 | 28 | 0.0 |  | {"acqNameList":[],"data":[]} |
| X16 acq_mode all | 200 | 28 | 0.0 |  | {"acqNameList":[],"data":[]} |
| X9 Nov-30 single | 200 | 623565 | 406.0 |  |  |
| X9 Nov results outcomes | 200 | 1427856 | 1807.0 |  |  |
| X9 Nov financial results | 200 | 2 | 0.0 |  | [] |
| X4 Nov | 200 | 57176 | 182.0 |  |  |
| X14 Nov | 200 | 208803 | 278.0 |  |  |
| X2 Nov window | 200 | 68390 | 58.0 |  |  |
| event-calendar | 200 | 5557 | 20.0 |  |  |

## 10. Reading the numbers (added by hand)

- **Throughput:** archives scaled cleanly: 1x1 3 files/s, 1x4 15/s, 5x4 40/s (one of five runners was refused with 403 from its first request, so IP luck matters), 20x4 175 files/s with no throttling. NSE JSON: about 0.7/s on 1x1, 35/s on 20x4; one 403 per config at the first call after cookie priming (the home page itself answers 403). Recommended: archives 20 runners x 4 threads; JSON 20 runners x 1-4 threads with retry; XBRL files at most about 10 requests/s per runner (a runner was blocked at about 11/s after about 130 files). The fan-out was not pushed past 20x4, so the true ceiling is not measured.
- **Rebuild estimate:** the table in section 4 sums to about 21 minutes of fetch on 20 runners, plus parse/write (13 months of prices parsed in 6 s, 15 months of NAV in 20 s on one runner; 20 years scales to roughly 2 min and 5 min) plus about 1 minute of job start-up per stage. That fits under 1 hour only if recent-quarter fundamentals exist, and they do not (section 8). Whole-market XBRL history before 2025 and prices are the heavy lanes; NAV since 2006 is bandwidth-bound (about 70 MB per 90 days now).
- **Throttle stops** were per shard: the daily stage (5x4) and the NAV stage (3 threads) ran without any 403/429.
