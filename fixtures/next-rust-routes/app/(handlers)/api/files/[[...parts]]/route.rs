use js_sys::{JSON, Object};
use wasm_bindgen::prelude::*;
use web_sys::{Request, Response};

#[wasm_bindgen]
pub fn get(_request: Request, params: Object) -> Result<Response, JsValue> {
    let json = JSON::stringify(&params)?;
    Response::new_with_opt_str(json.as_string().as_deref())
}
