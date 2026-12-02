package item

import (
	"encoding/json"
	"io"
	"net/http"
)

func GET(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{
		"id": r.PathValue("id"), "path": r.URL.EscapedPath(), "query": r.URL.RawQuery,
		"proxy": r.Header.Get("X-Go-Proxy"), "url": r.URL.String(), "scheme": r.URL.Scheme,
		"urlHost": r.URL.Host, "host": r.Host, "uri": r.RequestURI,
	})
}

func write(w http.ResponseWriter, r *http.Request) {
	w.Header().Add("Set-Cookie", "first=1; Path=/")
	w.Header().Add("Set-Cookie", "second=2; Path=/")
	if text := r.Header.Get("X-Wire-Text"); text != "" {
		w.Header().Set("X-Go-Text", "café雪")
		io.WriteString(w, text)
		return
	}
	w.Header().Set("X-Method", r.Method)
	w.Header().Set("X-Go-Proxy", r.Header.Get("X-Go-Proxy"))
	w.Header().Set("X-Target", r.URL.String())
	w.WriteHeader(http.StatusAccepted)
	io.Copy(w, r.Body)
}

func POST(w http.ResponseWriter, r *http.Request)    { write(w, r) }
func PUT(w http.ResponseWriter, r *http.Request)     { write(w, r) }
func PATCH(w http.ResponseWriter, r *http.Request)   { write(w, r) }
func DELETE(w http.ResponseWriter, r *http.Request)  { write(w, r) }
func HEAD(w http.ResponseWriter, r *http.Request)    { write(w, r) }
func OPTIONS(w http.ResponseWriter, r *http.Request) { write(w, r) }
