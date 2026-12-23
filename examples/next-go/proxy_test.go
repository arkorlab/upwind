package locale

import (
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	"nextjs.org/go/proxy"
)

func TestPathOnlyMatchers(t *testing.T) {
	want := []proxy.Matcher{{Source: "/"}, {Source: "/en"}}
	if !reflect.DeepEqual(Config.Matcher, want) {
		t.Errorf("Config.Matcher = %#v, want %#v", Config.Matcher, want)
	}
}

func TestPreferredLocale(t *testing.T) {
	for _, tc := range []struct{ cookie, header, want string }{
		{"locale=en", "ja-JP", "en"},
		{"locale=ja", "en", "ja"},
		{"locale=fr", "ja", "ja"},
		{"locale=en; locale=%6a%61", "en", "ja"},
		{"locale=en; locale=%", "ja", "en"},
		{"locale=ja; locale=%ff", "en", "ja"},
		{"", "fr, ja-JP;q=0.8, en;q=0.5", "ja"},
		{"", "ja;q=0.2, en-US;q=0.9", "en"},
		{"", "ja-JP; Q = 0.8, en;q=0.7", "ja"},
		{"", "JA-jp, en", "ja"},
		{"", "en, ja", "en"},
		{"", "ja;q=0, fr", "en"},
		{"", "ja;q=invalid", "en"},
		{"", "ja;q=1.1", "en"},
		{"", "*", "en"},
		{"", "", "en"},
	} {
		r := httptest.NewRequest(http.MethodGet, "/", nil)
		r.Header.Set("Accept-Language", tc.header)
		if tc.cookie != "" {
			r.Header.Set("Cookie", tc.cookie)
		}
		if got := preferredLocale(r); got != tc.want {
			t.Errorf("cookie %q, Accept-Language %q: got %q, want %q", tc.cookie, tc.header, got, tc.want)
		}
	}
}

func TestJapaneseRedirect(t *testing.T) {
	const query = "?seed=%E6%9D%B1%E4%BA%AC&tag=a%2Fb&tag=b%2Bc"
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		r := httptest.NewRequest(method, "/"+query, nil)
		r.Header.Set("Accept-Language", "fr-FR,ja-JP;q=0.9,en;q=0.5")
		w := httptest.NewRecorder()
		Proxy(w, r)
		if w.Code != http.StatusTemporaryRedirect || w.Header().Get("Location") != "/ja"+query ||
			w.Header().Get("Cache-Control") != "private, no-store" ||
			w.Header().Get("Vary") != "Cookie, Accept-Language" || w.Header().Get("Set-Cookie") != "" {
			t.Errorf("%s /: got %d, headers %v", method, w.Code, w.Header())
		}
	}
}

func TestEnglishRedirect(t *testing.T) {
	for _, tc := range []struct {
		method, accept, prefetchHeader, prefetchValue string
		save                                          bool
	}{
		{"GET", "application/xml, TEXT/HTML", "", "", true},
		{"GET", "", "", "", false},
		{"HEAD", "text/html", "", "", false},
		{"GET", "text/x-component", "", "", false},
		{"GET", "text/html", "Sec-Purpose", "PreFetch;prerender", false},
		{"GET", "text/html", "Purpose", "PREFETCH", false},
		{"GET", "text/html", "X-Moz", "Prefetch", false},
	} {
		r := httptest.NewRequest(tc.method, "/en/?seed=a%2Bb", nil)
		r.Header.Set("Accept", tc.accept)
		if tc.prefetchHeader != "" {
			r.Header.Add(tc.prefetchHeader, tc.prefetchValue)
		}
		w := httptest.NewRecorder()
		Proxy(w, r)
		if w.Code != http.StatusPermanentRedirect || w.Header().Get("Location") != "/?seed=a%2Bb" ||
			w.Header().Get("Cache-Control") != "private, no-store" || (w.Header().Get("Set-Cookie") != "") != tc.save {
			t.Errorf("%+v: got %d, headers %v", tc, w.Code, w.Header())
		}
	}
}

func TestEnglishCookie(t *testing.T) {
	for _, tc := range []struct {
		target, forwarded string
		secure            bool
	}{
		{"http://localhost/en", "", false},
		{"https://demo.example/en", "", true},
		{"/en", "https", true},
		{"/en", "http", false},
	} {
		r := httptest.NewRequest(http.MethodGet, tc.target, nil)
		r.Header.Set("Accept", "text/html")
		r.Header.Set("X-Forwarded-Proto", tc.forwarded)
		w := httptest.NewRecorder()
		Proxy(w, r)
		cookies := w.Result().Cookies()
		if len(cookies) != 1 {
			t.Fatalf("%+v: got cookies %v", tc, cookies)
		}
		c := cookies[0]
		if c.Name != "locale" || c.Value != "en" || c.Path != "/" || c.Domain != "" ||
			c.MaxAge != 365*24*60*60 || !c.HttpOnly || c.SameSite != http.SameSiteLaxMode || c.Secure != tc.secure {
			t.Errorf("%+v: got cookie %s", tc, c)
		}
	}
}

func TestPassThrough(t *testing.T) {
	for _, tc := range []struct{ method, path, language string }{
		{"GET", "/", "en-US,en;q=0.9,ja;q=0.1"},
		{"HEAD", "/", "en"},
		{"POST", "/", "ja"},
		{"POST", "/en", "ja"},
		{"GET", "/ja", "ja"},
		{"GET", "/en/unknown", "ja"},
		{"GET", "/EN", "ja"},
		{"GET", "/_next/static/chunks/app.js", "ja"},
		{"GET", "/api/identicon", "ja"},
	} {
		r := httptest.NewRequest(tc.method, tc.path, nil)
		r.Header.Set("Accept-Language", tc.language)
		r.Header.Set("Accept", "text/html")
		w := httptest.NewRecorder()
		Proxy(w, r)
		if w.Header().Get("X-Middleware-Next") != "1" || w.Header().Get("Location") != "" || w.Header().Get("Set-Cookie") != "" {
			t.Errorf("%+v: got %d, headers %v", tc, w.Code, w.Header())
		}
		if tc.path == "/" && (tc.method == http.MethodGet || tc.method == http.MethodHead) && w.Header().Get("Cache-Control") != "no-cache" {
			t.Errorf("English home page has unexpected cache headers: %v", w.Header())
		}
	}
}
