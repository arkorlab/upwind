// Package dispatch implements the HTTP conventions of a Next.js Go Route Handler.
package dispatch

import (
	"context"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"unicode/utf8"
)

type paramsKey struct{}

func ParamValues(r *http.Request, name string) []string {
	params, _ := r.Context().Value(paramsKey{}).(map[string][]string)
	return params[name]
}

func parts(path string) []string {
	path = strings.TrimSuffix(strings.TrimPrefix(path, "/"), "/")
	if path == "" {
		return nil
	}
	return strings.Split(path, "/")
}

func capture(pattern, encoded []string) (map[string][]string, int) {
	values := make([]string, len(encoded))
	for i, segment := range encoded {
		if segment == "" {
			return nil, http.StatusNotFound
		}
		value, err := url.PathUnescape(segment)
		if err != nil || !utf8.ValidString(value) {
			return nil, http.StatusBadRequest
		}
		values[i] = value
	}
	params := make(map[string][]string)
	for _, segment := range pattern {
		optional := strings.HasPrefix(segment, "[[...") && strings.HasSuffix(segment, "]]")
		catchAll := strings.HasPrefix(segment, "[...") && strings.HasSuffix(segment, "]")
		if optional || catchAll {
			if len(values) == 0 && !optional {
				return nil, http.StatusNotFound
			}
			if len(values) != 0 {
				name := segment[4 : len(segment)-1]
				if optional {
					name = segment[5 : len(segment)-2]
				}
				params[name] = values
			}
			values = nil
			break
		}
		if len(values) == 0 {
			return nil, http.StatusNotFound
		}
		if strings.HasPrefix(segment, "[") && strings.HasSuffix(segment, "]") {
			params[segment[1:len(segment)-1]] = values[:1]
		} else if segment != values[0] {
			return nil, http.StatusNotFound
		}
		values = values[1:]
	}
	if len(values) != 0 {
		return nil, http.StatusNotFound
	}
	// Next.js removes its separator prefix from decoded parameter values. The request URL
	// retains the original spelling, including when a client supplied the prefix.
	for _, segments := range params {
		for i := range segments {
			segments[i] = strings.TrimPrefix(segments[i], "_NEXTSEP_")
		}
	}
	return params, 0
}

func Handler(pathname string, methods map[string]http.HandlerFunc) http.Handler {
	if methods["HEAD"] == nil && methods["GET"] != nil {
		methods["HEAD"] = methods["GET"]
	}
	if methods["OPTIONS"] == nil {
		allow := []string{"OPTIONS"}
		for method := range methods {
			allow = append(allow, method)
		}
		sort.Strings(allow)
		value := strings.Join(allow, ", ")
		methods["OPTIONS"] = func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Allow", value)
			w.WriteHeader(http.StatusNoContent)
		}
	}
	pattern := parts(pathname)
	dynamic := false
	for _, s := range pattern {
		if strings.HasPrefix(s, "[") && strings.HasSuffix(s, "]") {
			dynamic = true
		}
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// The adapter has already resolved rewrites and selected the output.
		if dynamic {
			params, status := capture(pattern, parts(r.URL.EscapedPath()))
			if status == http.StatusNotFound {
				http.NotFound(w, r)
				return
			}
			if status != 0 {
				http.Error(w, "Invalid route parameters", status)
				return
			}
			for name, values := range params {
				r.SetPathValue(name, strings.Join(values, "/"))
			}
			r = r.WithContext(context.WithValue(r.Context(), paramsKey{}, params))
		}
		for name := range r.Header {
			if strings.EqualFold(name, "x-matched-path") || strings.HasPrefix(strings.ToLower(name), "x-next-internal-") {
				delete(r.Header, name)
			}
		}
		if method := methods[r.Method]; method != nil {
			defer func() {
				if r.MultipartForm != nil {
					r.MultipartForm.RemoveAll()
				}
			}()
			method(w, r)
		} else {
			w.WriteHeader(http.StatusMethodNotAllowed)
		}
	})
}
