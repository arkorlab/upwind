# Optional native addons

The build matrix exercises the same Route Handler with two installation layouts. Both runs use
a local test server. The Turbopack case also builds for Node.js and checks that the compiled addon
is available there.

| Bundler   | Install                                                |
| --------- | ------------------------------------------------------ |
| Turbopack | Compile both optional addons during installation.     |
| Webpack   | Skip the install scripts with `--ignore-scripts`.       |

The first case needs a C++ compiler and Python. Its `allowScripts` entries let npm 12 compile the
addons. If compilation fails, the test fails so the two cases cannot silently test the same layout.

Run the [build matrix](../../tools/next-matrix/README.md) from the repository root after building
`@stayingupwind/adapter`.
