# Notes for coding agents

- Slackwater is owned by Web3Vero. Runtime is Bun, with no package dependencies.
- Run `bun test` before and after any change.
- Never add API keys, a route that lets visitors write, or a retry around a paid call.
- Never remove the checker step. If it disagrees or can't be reached, recommend nothing.
