use js_sys::Object;
use wasm_bindgen::prelude::*;
use web_sys::{Request, Response};

#[wasm_bindgen]
pub fn get(_request: Request, _params: Object) -> Result<Response, JsValue> {
    Response::new_with_opt_str(Some("hello"))
}
