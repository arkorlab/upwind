package stream

import (
	"fmt"
	"io"
	"net/http"
	"time"
)

func GET(w http.ResponseWriter, r *http.Request) {
	flusher := w.(http.Flusher)
	if r.URL.Query().Has("headers") {
		w.Header().Set("X-Flush-State", "before first write")
		flusher.Flush()
		w.Header().Set("X-Flush-State", "after first write")
	}
	io.WriteString(w, "first\n")
	flusher.Flush()
	if r.URL.Query().Get("cancel") == "1" {
		select {
		case <-r.Context().Done():
			fmt.Println("go-stream-observed-cancellation")
		case <-time.After(10 * time.Second):
			io.WriteString(w, "cancellation timeout\n")
		}
		return
	}
	time.Sleep(250 * time.Millisecond)
	io.WriteString(w, "last\n")
}
