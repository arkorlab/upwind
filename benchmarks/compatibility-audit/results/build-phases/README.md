# Clean builds, timed again

[`builds.csv`](builds.csv) has every build that
[`reproductions/build-phases/phases.mjs`](../../reproductions/build-phases/phases.mjs) timed on
2026-12-27, with the published benchmark's own commands and nothing patched. Round 0 warms the machine
up and is in no median. 4 logical CPUs (Intel Xeon, 2.10 GHz), Node.js 24.24.0, Linux 6.18, a virtual
machine. It is 30–45 % slower than the one the published numbers are from: compare the ratios, not the
seconds.

`phases-core` ran while other work kept the load near 3, and `phases-core-2` began at a load of 10. The
`load_average` column has it for each build. The two agree on the ratios.

The applications other than `core` are written by
[`generate.mjs`](../../reproductions/build-phases/generate.mjs). `phases-nopre-*` time vinext with its
default, no prerendering, beside Upwind in the same rounds.
