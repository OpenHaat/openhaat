# Contributing to OpenHaat

Thanks for helping Indian merchants show up in AI shopping.

## Ways to help

- **Header mappings:** add the column names your marketplace or ERP template uses (`packages/core/src/columns.ts`), with a test.
- **Validation rules:** India-specific data checks (`packages/core/src/validate.ts`). Keep messages plain and actionable.
- **India extension:** propose field changes in GitHub Discussions before opening a PR against `spec/`.
- **Bugs:** include a small anonymised sample sheet that reproduces the problem.

## Setup

```bash
pnpm install
pnpm build
pnpm test
```

## Rules

- Every exporter change must keep the conformance tests passing (official ACP and UCP schemas in `packages/core/test/fixtures/schemas`).
- No personal data in examples or fixtures. Product and business data only.
- Commits must be signed off (`git commit -s`), certifying the [Developer Certificate of Origin](https://developercertificate.org/).
- By contributing you agree your contribution is licensed under Apache-2.0.

## Releases

Maintainers publish to npm from tags. See `docs/LAUNCH.md`.
