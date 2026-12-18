# Extraction eval

- `npm run eval:checks` evaluates the deterministic checks offline (no API key needed).
- `npm run eval:extraction` evaluates the LLM step on your own labelled documents.

To add a case: put `name.jpg` (or `.png` / `.pdf`) in `eval/cases/` and a hand-labelled `name.expected.json`
with the same shape as the extractor output (`number`, `date`, `supplier.inn`, `buyer.inn`, `lines[]`, `totals`).

Real client documents must never be committed: use synthetic or anonymised ones.
`eval/cases/` is git-ignored except for a `.gitkeep`.
