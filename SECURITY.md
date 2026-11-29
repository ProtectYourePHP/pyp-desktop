# Security policy

Please **do not open a public issue** for security problems. Report them privately via
[GitHub Security Advisories](https://github.com/ProtectYourePHP/pyp-desktop/security/advisories/new).
Problems in the bundled encoder or the loader belong to
[pyp-encoder](https://github.com/ProtectYourePHP/pyp-encoder/security/advisories/new).

PYP Desktop stores the uploaded `pyp.project.json` (it contains the project secrets) in the app's
data directory, never in the project folder or the ZIP. The Windows builds are not code-signed yet,
so Windows SmartScreen warns on the first start; compare the SHA-256 in the release notes.
