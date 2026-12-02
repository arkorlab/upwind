package encoded

import (
	"compress/gzip"
	"io"
	"net/http"
)

func GET(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Encoding", "gzip")
	w.Header().Set("Content-Type", "text/plain")
	gz := gzip.NewWriter(w)
	defer gz.Close()
	io.WriteString(gz, "first\n")
	gz.Flush()
	w.(http.Flusher).Flush()
	io.WriteString(gz, "last\n")
}
