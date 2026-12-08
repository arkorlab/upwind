use js_sys::{Function, Object, Promise, Reflect};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;
use web_sys::{Request, Response};

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name = setTimeout)]
    fn set_timeout(callback: &Function, milliseconds: i32);
}

#[wasm_bindgen]
pub async fn get(request: Request, params: Object) -> Result<Response, JsValue> {
    if request.headers().has("x-request-id")? {
        JsFuture::from(Promise::new(&mut |resolve, _reject| {
            set_timeout(&resolve, 25);
        }))
        .await?;
    }
    let id = Reflect::get(&params, &"id".into())?;
    let response = Response::new_with_opt_str(id.as_string().as_deref())?;
    response.headers().set("x-request-url", &request.url())?;
    if let Some(marker) = request.headers().get("x-request-id")? {
        response.headers().set("x-request-id", &marker)?;
    }
    Ok(response)
}

#[wasm_bindgen]
pub fn post(request: Request, _params: Object) -> Result<Response, JsValue> {
    // Preserve the request's stream without reading its bytes into Wasm memory.
    let response = Response::new_with_opt_readable_stream(request.body().as_ref())?;
    let marker = request.headers().get("x-rust-test")?.unwrap_or_default();
    response.headers().set("x-rust-test", &marker)?;
    Ok(response)
}

fn method(request: Request) -> Result<Response, JsValue> {
    let response = Response::new()?;
    response.headers().set("x-method", &request.method())?;
    Ok(response)
}

#[wasm_bindgen]
pub fn put(request: Request, _params: Object) -> Result<Response, JsValue> {
    method(request)
}

#[wasm_bindgen]
pub fn patch(request: Request, _params: Object) -> Result<Response, JsValue> {
    method(request)
}

#[wasm_bindgen]
pub fn delete(request: Request, _params: Object) -> Result<Response, JsValue> {
    method(request)
}

#[wasm_bindgen]
pub fn head(request: Request, _params: Object) -> Result<Response, JsValue> {
    method(request)
}

#[wasm_bindgen]
pub fn options(request: Request, _params: Object) -> Result<Response, JsValue> {
    method(request)
}
