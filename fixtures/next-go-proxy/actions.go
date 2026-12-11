package gate

import (
	"io"
	"net/http"
	"nextjs.org/go/proxy"
)

func respond(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("x-go-proxy", "visited")
	switch r.URL.Path {
	case "/site/probe/direct":
		w.WriteHeader(http.StatusTeapot)
		io.WriteString(w, "from Go")
	case "/site/probe/choices":
		w.Header().Set("Location", "/site/inspect")
		w.WriteHeader(http.StatusMultipleChoices)
		io.WriteString(w, "HTML or JSON")
	case "/site/probe/redirect":
		http.Redirect(w, r, "/site/inspect", http.StatusTemporaryRedirect)
	case "/site/probe/rewrite":
		body, err := io.ReadAll(r.Body)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		headers := r.Header.Clone()
		headers.Set("Host", r.Host)
		headers.Set("x-from-go", string(body))
		proxy.Rewrite(w, "/site/inspect?rewritten=yes", proxy.WithRequestHeaders(headers))
	default:
		http.SetCookie(w, &http.Cookie{Name: "first", Value: "one", Path: "/", HttpOnly: true})
		http.SetCookie(w, &http.Cookie{Name: "second", Value: "two", Path: "/"})
		proxy.Next(w)
	}
}
