use std::{fmt, str::FromStr};

use js_sys::Object;
use wasm_bindgen::prelude::*;
use web_sys::{Request, Response, ResponseInit, Url};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Rgb([u8; 3]);

#[derive(Debug, PartialEq, Eq)]
enum ColorError {
    Missing,
    WrongLength,
    InvalidDigit,
}

impl fmt::Display for ColorError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Missing => "The color query parameter is required.",
            Self::WrongLength => "A color needs three or six hexadecimal digits.",
            Self::InvalidDigit => "Use hexadecimal digits 0-9, A-F or a-f.",
        })
    }
}

impl FromStr for Rgb {
    type Err = ColorError;

    fn from_str(input: &str) -> Result<Self, Self::Err> {
        fn nibble(byte: u8) -> Result<u8, ColorError> {
            match byte {
                b'0'..=b'9' => Ok(byte - b'0'),
                b'A'..=b'F' => Ok(byte - b'A' + 10),
                b'a'..=b'f' => Ok(byte - b'a' + 10),
                _ => Err(ColorError::InvalidDigit),
            }
        }

        let digits = input.strip_prefix('#').unwrap_or(input).as_bytes();
        match *digits {
            [r, g, b] => Ok(Self([nibble(r)? * 17, nibble(g)? * 17, nibble(b)? * 17])),
            [r1, r2, g1, g2, b1, b2] => {
                let channel = |hi, lo| Ok(nibble(hi)? * 16 + nibble(lo)?);
                Ok(Self([channel(r1, r2)?, channel(g1, g2)?, channel(b1, b2)?]))
            }
            _ => Err(ColorError::WrongLength),
        }
    }
}

impl fmt::Display for Rgb {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let [r, g, b] = self.0;
        write!(f, "#{r:02X}{g:02X}{b:02X}")
    }
}

impl Rgb {
    fn blend(self, toward: u8, quarters: u16) -> Self {
        Self(self.0.map(|channel| {
            let total = u16::from(channel) * (4 - quarters) + u16::from(toward) * quarters;
            ((total + 2) / 4) as u8
        }))
    }

    fn palette(self) -> [Self; 5] {
        [
            self.blend(0, 2),
            self.blend(0, 1),
            self,
            self.blend(255, 1),
            self.blend(255, 2),
        ]
    }
}

fn render_svg(base: Rgb) -> String {
    let swatches: String = base
        .palette()
        .into_iter()
        .enumerate()
        .map(|(index, color)| {
            let x = index * 150;
            let middle = x + 75;
            format!(
                r#"<rect x="{x}" width="150" height="212" fill="{color}"/>
<text x="{middle}" y="242">{color}</text>
"#
            )
        })
        .collect();
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="750" height="260" viewBox="0 0 750 260"
     role="img" aria-labelledby="title desc">
<title id="title">Palette for {base}</title>
<desc id="desc">Two shades, the base color and two tints, each with its hexadecimal value.</desc>
<rect width="750" height="260" fill="white"/>
<g fill="#202020" font-family="monospace" font-size="24" text-anchor="middle">
{swatches}</g>
</svg>"##
    )
}

#[wasm_bindgen]
pub fn get(request: Request, _params: Object) -> Result<Response, JsValue> {
    let input = Url::new(&request.url())?.search_params().get("color");
    let color = input
        .as_deref()
        .ok_or(ColorError::Missing)
        .and_then(Rgb::from_str);
    let (status, content_type, cache, body) = match color {
        Ok(base) => (
            200,
            "image/svg+xml; charset=utf-8",
            "public, max-age=3600",
            render_svg(base),
        ),
        Err(error) => (
            400,
            "text/plain; charset=utf-8",
            "no-store",
            error.to_string(),
        ),
    };
    let init = ResponseInit::new();
    init.set_status(status);
    let response = Response::new_with_opt_str_and_init(Some(&body), &init)?;
    let headers = response.headers();
    headers.set("Content-Type", content_type)?;
    headers.set("Cache-Control", cache)?;
    headers.set("X-Rust-Arch", std::env::consts::ARCH)?;
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shorthand_and_case_produce_identical_svgs() {
        let expected = Rgb::from_str("aabbcc").unwrap();
        for input in ["#aBc", "ABC", "#AaBbCc"] {
            assert_eq!(
                render_svg(Rgb::from_str(input).unwrap()),
                render_svg(expected)
            );
        }
        assert_eq!(expected.to_string(), "#AABBCC");
    }

    #[test]
    fn malformed_input_never_becomes_an_svg() {
        for input in [
            "", "#", "#00", "#abcd", "abcdef0", "#a+f", "xyz", "abéde", "<svg/>",
        ] {
            assert!(Rgb::from_str(input).is_err(), "{input:?}");
        }
    }

    #[test]
    fn labels_match_the_fill_and_the_base_is_in_the_middle() {
        let base = Rgb::from_str("#f76a41").unwrap();
        let expected = ["#7C3521", "#B95031", "#F76A41", "#F98F71", "#FBB5A0"];
        assert_eq!(base.palette().map(|color| color.to_string()), expected);
        let svg = render_svg(base);
        for color in expected {
            assert!(svg.contains(&format!("fill=\"{color}\"")));
            assert!(svg.contains(&format!(">{color}</text>")));
        }
    }
}
