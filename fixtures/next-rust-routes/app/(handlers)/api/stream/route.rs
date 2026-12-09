use js_sys::{Function, Object, Uint8Array};
use wasm_bindgen::prelude::*;
use web_sys::{
    ReadableStream, ReadableStreamDefaultController, Request, Response, UnderlyingSource,
};

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name = setTimeout)]
    fn set_timeout(callback: &Function, milliseconds: i32);

    #[wasm_bindgen(js_namespace = console, js_name = log)]
    fn log(message: &str);
}

#[wasm_bindgen]
pub fn get(request: Request, _params: Object) -> Result<Response, JsValue> {
    let source = UnderlyingSource::new();
    let until_cancelled = request.url().ends_with("?cancel=1");
    if until_cancelled {
        let signal = request.signal();
        let abort =
            Closure::once_into_js(|| log("rust-stream-observed-cancellation: request aborted"));
        signal.set_onabort(Some(abort.unchecked_ref()));
        let cancel =
            Closure::once_into_js(|| log("rust-stream-observed-cancellation: body cancelled"));
        source.set_cancel(cancel.unchecked_ref());
    }
    let start = Closure::once_into_js(move |controller: ReadableStreamDefaultController| {
        controller.enqueue_with_chunk(&Uint8Array::from(&b"first\n"[..]))?;
        let finish = Closure::once_into_js(move || {
            let chunk: &[u8] = if until_cancelled {
                b"cancellation timeout\n"
            } else {
                b"last\n"
            };
            // The consumer may have cancelled the body after reading the first chunk.
            if controller
                .enqueue_with_chunk(&Uint8Array::from(chunk))
                .is_ok()
            {
                let _ = controller.close();
            }
        });
        set_timeout(
            finish.unchecked_ref(),
            if until_cancelled { 10_000 } else { 250 },
        );
        Ok::<(), JsValue>(())
    });
    source.set_start(start.unchecked_ref());
    let stream = ReadableStream::new_with_underlying_source(&source)?;
    Response::new_with_opt_readable_stream(Some(&stream))
}
