# TypeScript and ESLint upgrade

## Verification

Used Node 24.22.3 and pnpm 10.34.9 on Linux. A frozen install resolved TypeScript 6.0.3 and
ESLint 10.16.0, including the ESLint copies used by ion's lint rules and health checks.
The installed TypeScript ESLint parser supports TypeScript versions below 6.1.0. The Node
types stay at 24.19.4 for the Node 24 runtime used by CI and the packaged desktop app.

Built the desktop frontend, daemon, CLI, and their workspace dependencies. The desktop type check,
custom lint-rule tests, and health tool's tests passed. Started the built daemon in an isolated synthetic home, created a
project, and sent a chat with the fake agent. Checked the resulting chat and question lists from
the built CLI. The dependency audit reported no known vulnerabilities.

The CLI smoke used the Linux fallback for an unavailable sandbox helper in a fake-agent
fixture. A packaged macOS build and real-agent checks remain outside this capture.

## Evidence

[Compiler, lint, dependency, and CLI results](checks.txt)

## Design Lab

The change is in development dependencies. The screens, CLI text, and runtime behavior
observed in the smoke check still match the current Lab.
