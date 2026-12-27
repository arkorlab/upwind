/** A `.wasm` file as workerd has it: compiled when the Worker was uploaded. */
declare module '*.wasm' {
  const module: WebAssembly.Module;
  export default module;
}
