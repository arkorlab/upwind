package stream

import (
	"fmt"
	"io"
	"net/http"
	"time"
)

func GET(w http.ResponseWriter, r *http.Request) {
	io.WriteString(w, "first\n")
	w.(http.Flusher).Flush()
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
