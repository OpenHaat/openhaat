# Security

Please report vulnerabilities privately to **security@openhaat.dev** (or open a GitHub private security advisory). Do not open a public issue.

The hosted server fetches URLs supplied by users (store checks and UCP feeds). It blocks private, loopback and link-local addresses at connection time, limits redirects, response size and ports, and rate-limits requests. Reports about bypasses are especially welcome.

Feed content is untrusted. UCP descriptions may contain HTML or markdown; platforms must sanitise before rendering, as the UCP specification requires.
