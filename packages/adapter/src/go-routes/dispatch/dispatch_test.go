package dispatch

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCatchAll(t *testing.T) {
	handler := Handler("/base/items/[[...slug]]", map[string]http.HandlerFunc{"GET": func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode([]any{r.PathValue("slug"), ParamValues(r, "slug"), r.Header.Get("x-matched-path"), r.Header.Get("x-next-internal-token")})
	}})
	for _, tc := range []struct{ url, body string }{
		{"/base/items/a%2Fb/_NEXTSEP_c", `["a/b/c",["a/b","c"],"",""]` + "\n"},
		{"/base/items", `["",null,"",""]` + "\n"},
	} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("GET", tc.url, nil)
		r.Header.Set("x-matched-path", "/unrelated")
		r.Header.Set("x-next-internal-token", "hidden")
		handler.ServeHTTP(w, r)
		if w.Code != 200 || w.Body.String() != tc.body {
			t.Errorf("%s responded %d %s", tc.url, w.Code, w.Body.String())
		}
	}
}

func TestRequiredCatchAllRejectsMissingAndEmptySegments(t *testing.T) {
	handler := Handler("/files/[...parts]", map[string]http.HandlerFunc{"GET": func(http.ResponseWriter, *http.Request) { t.Fatal("handler invoked without a complete match") }})
	for _, path := range []string{"/files", "/files/", "/files/a//b"} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != http.StatusNotFound {
			t.Errorf("%s: got %d, want 404", path, w.Code)
		}
	}
}

func TestRoutingAndMethods(t *testing.T) {
	handler := Handler("/base/items/[id]", map[string]http.HandlerFunc{"GET": func(w http.ResponseWriter, r *http.Request) { w.Header().Set("X-Method", r.Method) }})
	for _, tc := range []struct {
		method, url string
		status      int
		allow       string
	}{
		{"HEAD", "/base/items/1", 200, ""}, {"OPTIONS", "/base/items/1", 204, "GET, HEAD, OPTIONS"},
		{"POST", "/base/items/1", 405, ""}, {"GET", "/items/1", 404, ""}, {"GET", "/base/items/%FF", 400, ""},
	} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest(tc.method, tc.url, nil)
		handler.ServeHTTP(w, r)
		if w.Code != tc.status || w.Header().Get("Allow") != tc.allow {
			t.Errorf("%s %s returned %d allow=%q", tc.method, tc.url, w.Code, w.Header().Get("Allow"))
		}
		if tc.method == "HEAD" && w.Header().Get("X-Method") != "HEAD" {
			t.Error("HEAD fallback changed request method")
		}
	}
}
