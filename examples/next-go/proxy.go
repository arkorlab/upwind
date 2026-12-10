package locale

import (
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"nextjs.org/go/proxy"
)

// Read Accept-Language in Go. Browser language lists routinely contain commas.
var Config = proxy.Config{Matcher: []proxy.Matcher{{Source: "/"}, {Source: "/en"}}}

func Proxy(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		proxy.Next(w)
		return
	}
	switch r.URL.Path {
	case "/":
		if preferredLocale(r) == "ja" {
			w.Header().Set("Vary", "Cookie, Accept-Language")
			redirect(w, r, "/ja", http.StatusTemporaryRedirect)
			return
		}
		// A cache in front of Next must ask the Proxy before reusing the English page.
		w.Header().Set("Cache-Control", "no-cache")
	case "/en", "/en/":
		if isDocumentNavigation(r) {
			const year = 365 * 24 * time.Hour
			// Next and upwind forward the client-facing scheme to the Go process.
			proto, _, _ := strings.Cut(r.Header.Get("X-Forwarded-Proto"), ",")
			http.SetCookie(w, &http.Cookie{
				Name:     "locale",
				Value:    "en",
				Path:     "/",
				MaxAge:   int(year.Seconds()),
				Expires:  time.Now().Add(year),
				HttpOnly: true,
				SameSite: http.SameSiteLaxMode,
				Secure:   r.TLS != nil || r.URL.Scheme == "https" || strings.EqualFold(strings.TrimSpace(proto), "https"),
			})
		}
		redirect(w, r, "/", http.StatusPermanentRedirect)
		return
	}
	proxy.Next(w)
}

func redirect(w http.ResponseWriter, r *http.Request, path string, status int) {
	location := url.URL{Path: path, RawQuery: r.URL.RawQuery, ForceQuery: r.URL.ForceQuery}
	w.Header().Set("Location", location.RequestURI())
	w.Header().Set("Cache-Control", "private, no-store")
	w.WriteHeader(status)
}

func isDocumentNavigation(r *http.Request) bool {
	if r.Method != http.MethodGet || !headerContains(r.Header, "Accept", "text/html") {
		return false
	}
	for _, name := range []string{"Sec-Purpose", "Purpose", "X-Moz"} {
		if headerContains(r.Header, name, "prefetch") {
			return false
		}
	}
	return true
}

func headerContains(headers http.Header, name, value string) bool {
	for _, field := range headers.Values(name) {
		if strings.Contains(strings.ToLower(field), value) {
			return true
		}
	}
	return false
}

func preferredLocale(r *http.Request) string {
	// Next's request cookies use the last successfully decoded value for each name.
	for _, cookie := range slices.Backward(r.CookiesNamed("locale")) {
		value, err := url.PathUnescape(cookie.Value)
		if err != nil || !utf8.ValidString(value) {
			continue
		}
		if value == "en" || value == "ja" {
			return value
		}
		break
	}
	best, highest := "en", 0.0
	for _, field := range r.Header.Values("Accept-Language") {
		for entry := range strings.SplitSeq(field, ",") {
			tag, params, _ := strings.Cut(entry, ";")
			language, _, _ := strings.Cut(strings.ToLower(strings.TrimSpace(tag)), "-")
			if language != "ja" && language != "en" {
				continue
			}
			// Equal preferences retain the order the browser sent.
			q := quality(params)
			if q == 1 {
				return language
			}
			if q > highest && q < 1 {
				best, highest = language, q
			}
		}
	}
	return best
}

func quality(params string) float64 {
	for param := range strings.SplitSeq(params, ";") {
		key, value, ok := strings.Cut(param, "=")
		if ok && strings.EqualFold(strings.TrimSpace(key), "q") {
			q, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
			if err != nil {
				return 0
			}
			return q
		}
	}
	return 1
}
