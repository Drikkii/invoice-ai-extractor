# invoice-ai-extractor

LLM extraction of Russian accounting documents (UPD, TORG-12, invoices, acts) from photos and scans, with the verification done **in code, not by the model**.

The model only reads the document into a strict JSON schema. Everything that can be checked deterministically is checked deterministically, and anything doubtful is flagged for a human instead of being silently "fixed".

## Pipeline

1. **Extract** (`src/recognize.js`): page images go to the Claude API; the answer is forced into a strict schema (structured output). The model also reports which fields it is unsure about.
2. **Verify** (`src/checks.js`, `src/inn.js`): line arithmetic (qty x price, sum, VAT), VAT rate vs. amounts, totals vs. lines, INN/KPP checksums, dates, missing customs declaration numbers for imported goods.
3. **Export**:
   - Excel with problem cells highlighted and annotated (`src/export1c.js`)
   - XML UPD 5.03 for accounting software import, windows-1251 (`src/xmlupd.js`, `src/cp1251.js`)

## Design notes

- Human in the loop: issues are listed per line and per cell; nothing is auto-corrected.
- Personal data of signatories is deliberately not extracted.
- Token usage and approximate cost are reported for every call.

## Usage

```bash
npm install
cp .env.example .env        # add ANTHROPIC_API_KEY
npm test                    # 18 tests, no API key needed
npm run try -- path/to/scan.jpg
```

Requires Node.js 20+.

## Evaluation

`npm run eval:checks` injects 11 kinds of known errors (wrong quantity, price, VAT or totals, bad INN/KPP, missing number, future date, missing VAT rate, import without a customs declaration) into 500 seeded synthetic documents. Current result: **5500/5500 injected errors caught, 0/500 false positives on clean documents** (offline, no API key).

`npm run eval:extraction` measures field-level accuracy of the LLM step on hand-labelled documents (see [eval/README.md](eval/README.md)). The harness is ready; accuracy numbers will be published here once a labelled synthetic set is added.

## Tests
The checks, INN/KPP validation, Excel and XML export are covered by unit tests with synthetic data. No real documents are included in this repository.

## License

MIT

Author: [Pavel (Drikkii)](https://github.com/Drikkii), full-stack JS/TS developer.
