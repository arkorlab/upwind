//go:build js && wasm

package main

import (
	"context"
	"io"
	"net/http"
	"syscall/js"
	"testing"
)

func TestCanceledUploadReadAfterEOFOrWithBufferedBytes(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	body := &workerBody{ctx: ctx, closed: true}
	var dst [1]byte
	if _, err := body.Read(dst[:]); err != io.EOF {
		t.Fatalf("expected a clean end before cancellation, got %v", err)
	}
	cancel()
	if _, err := body.Read(dst[:]); err != context.Canceled {
		t.Fatalf("read after cancellation = %v", err)
	}
	body.closed = false
	body.chunk = js.Global().Get("Uint8Array").New(3)
	if n, err := body.Read(dst[:]); n != 0 || err != context.Canceled {
		t.Fatalf("buffered read after cancellation = (%d, %v)", n, err)
	}
}

func TestWriteHeaderFetchStatusRange(t *testing.T) {
	w := &workerWriter{header: make(http.Header)}
	w.WriteHeader(http.StatusEarlyHints)
	if w.status != 0 {
		t.Fatalf("interim response committed %d", w.status)
	}
	func() {
		defer func() {
			if recover() == nil {
				t.Fatal("WriteHeader(600) accepted an unrepresentable response")
			}
		}()
		w.WriteHeader(600)
	}()
	w.WriteHeader(599)
	if w.status != 599 {
		t.Fatalf("cannot commit 599 after the failed WriteHeader: got %d", w.status)
	}
	w.WriteHeader(http.StatusOK)
	if w.status != 599 {
		t.Fatalf("replaced the committed response with %d", w.status)
	}
}

func TestInvalidHeaderBytesFailBeforeEnteringJavaScript(t *testing.T) {
	w := &workerWriter{header: make(http.Header)}
	w.Header().Set("X-Value", string([]byte{0xff}))
	defer func() {
		if recovered := recover(); recovered != "Go response header contains invalid UTF-8" {
			t.Fatalf("unexpected result for invalid header bytes: %v", recovered)
		}
	}()
	w.Flush()
}

func TestBodylessStatusRejectsWriteBeforeContentSniffing(t *testing.T) {
	for _, status := range []int{http.StatusNoContent, http.StatusNotModified} {
		w := &workerWriter{header: make(http.Header)}
		w.WriteHeader(status)
		if n, err := w.Write(nil); n != 0 || err != nil {
			t.Errorf("status %d: empty Write = (%d, %v)", status, n, err)
		}
		n, err := w.Write([]byte("example"))
		if n != 0 || err != http.ErrBodyNotAllowed || w.sealed.Get("Content-Type") != "" {
			t.Errorf("status %d: Write = (%d, %v), headers = %v", status, n, err, w.sealed)
		}
	}
}
