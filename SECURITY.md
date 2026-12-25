# Security policy

## Reporting a vulnerability

**Please do not open a public issue.** Email [security@arkor.ai](mailto:security@arkor.ai) instead.
We acknowledge a report within 48 hours.

Say which package and version is affected, what an attacker can do, and how to reproduce it.

## Supported versions

| Version                   | Gets security fixes |
| ------------------------- | ------------------- |
| The newest release on npm | Yes                 |
| Any release before it     | No                  |

Upwind is before 1.0. Every package is released from `main` under one version, and a fix goes out in
the next release. None is carried back to an earlier one.

A fix reaches an app that is already deployed when its Upwind packages are upgraded together and it is
built and deployed again. Some fixes are in what a build writes, and others are in the Workers that
the deployments of a project share.
