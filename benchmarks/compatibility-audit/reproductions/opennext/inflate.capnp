using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "probe", worker = (
    modules = [
      (name = "inflate.mjs", esModule = embed "inflate.mjs"),
      (name = "sample.mjs", esModule = embed "sample.mjs")
    ],
    compatibilityDate = "2026-12-01",
    compatibilityFlags = ["nodejs_compat", "global_fetch_strictly_public"]
  ))],
  sockets = [(name = "local", http = (), service = "probe")]
);
