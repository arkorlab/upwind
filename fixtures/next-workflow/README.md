# `fixtures/next-workflow`

An application that uses the Workflow SDK (`workflow`, 5.x): a workflow with steps and a sleep,
started from a route handler, and `withWorkflow` around an otherwise empty configuration.

What it is here to show: that the SDK's flow route comes out of the application's Function and into
one of its own (`functions.workflow`, with `workflow.route` naming it), which answers that route
alone and routes a delivery through none of the application's rules; and that the WebAssembly the
SDK's QuickJS engine has in its own code is taken out of it and carried compiled.

`app/api/runs` lists the runs through the SDK's runtime (`workflow/runtime`), which nothing else of
the application asks for. That an application which does ask still builds is what it shows: the
runtime imports `node:vm`, and in a release that has the engine in its own code, as this one, it
brings the engine along.

The build needs no World: the adapter warns that the host named none (`workflowWorldModule`), which
is what a build without a host's World is told, and the bundle is what it would otherwise be.

The `next` version in `package.json` is not a declaration of anything. `tools/next-matrix`
overwrites it for every build it runs; it is there so that an `npm install` in this directory,
for looking at something by hand, gets a version that works. `workflow` is pinned to the release
the adapter was checked against.
