# Agent instructions for WonderScout

These rules apply to every coding agent working in this repository.

## Development policy

- Keep implementation focused and avoid scope creep.
- Run affected tests by default.
- Run integration tests only when relevant contracts change.
- Run full regression at milestone closure, before merge.
- Use ScriptedModel and offline fixtures for AI regression.
- Paid inference requires explicit owner approval.
- Reuse existing valid verification evidence.
- Keep reports concise.

## Safety rules

- Never regenerate or rewrite a stored assessment without owner approval.
- Never commit, push, merge, or start the next prompt unless the owner asks.
- Never print credentials, API keys, or `.env` values.
