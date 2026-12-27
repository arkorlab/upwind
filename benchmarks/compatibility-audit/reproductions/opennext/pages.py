"""Exact Pages fallback requests reviewed against Next 16.5.3 and the local HTTP control."""
from pathlib import Path
import re

# The links in the tests are conditional. Restrict attribution to direct document loads,
# excluding client navigations, control routes, blocking fallbacks and preview cookies.
REQUESTS = {}


def register(suite, page, name, url):
    key = ("test/e2e/" + suite + ".test.ts", name)
    assert key not in REQUESTS
    REQUESTS[key] = (page, url)


register("prerender-crawler", "prerender-crawler.test.ts",
         "Prerender crawler handling should return fallback for non-crawler correctly", "/blog/test-1")
register("fallback-route-params/fallback-route-params", "pages/[slug].js",
         "Fallback Dynamic Route Params should have correct fallback query (hydration)", "/second")
register("preview-fallback/preview-fallback", "pages/fallback/[post].js",
         "Preview mode with fallback pages should not write preview dynamic non-prerendered SSG page to cache with fallback",
         "/fallback/second")
for label, url in [("no segments", "/"), ("one segment", "/one"), ("two segments", "/one/two")]:
    register("dynamic-optional-routing-root-fallback/dynamic-optional-routing-root-fallback",
             "pages/[[...optionalName]].js",
             "Dynamic Optional Routing Root Fallback should render optional catch-all top-level route with " + label,
             url)
for locale, target in [("en", "sv"), ("sv", "en")]:
    register("i18n-data-fetching-redirect/redirect-from-context", "app/pages/gsp-fallback-redirect/[locale].js",
             f"i18n-data-fetching-redirect Redirect to locale from context gsp-fallback-redirect {locale}",
             f"/{locale}/gsp-fallback-redirect/from-ctx")
    register("i18n-data-fetching-redirect/redirect", "app/pages/gsp-fallback-redirect/[locale].js",
             f"i18n-data-fetching-redirect Redirect to another locale gsp-fallback-redirect {locale} -> {target}",
             f"/{locale}/gsp-fallback-redirect/{target}")
for title, suffix in [
    ("internal dynamic", "_gsp-blog_first"), ("internal normal", "_"),
    ("external", "_missing"), ("external domain", "external")
]:
    register("gssp-redirect/gssp-redirect", "pages/gsp-blog/[post].js",
             f"GS(S)P Redirect Support should apply redirect when fallback GSP page is visited directly ({title})",
             "/gsp-blog/redirect-dest-" + suffix)


def fallback_rule(next_dir: Path, suite: str, name: str, block: str):
    key = (suite, name)
    if key not in REQUESTS:
        return None
    page, url = REQUESTS[key]
    source = (next_dir / suite).parent / page
    if "fallback: true" not in source.read_text():
        return None
    if "Invariant: received non-pages cache entry in pages handler" not in block:
        return None
    if not re.search(r"^\[wrangler:info\] GET " + re.escape(url) + " 500 ", block, re.M):
        return None
    return "runtime", "12", "ON-PAGES-FALLBACK", f"GET {url} 500, non-pages cache entry for Pages fallback"
