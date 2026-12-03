// This file is compiled together with the generated Go Route Handler entrypoint for js/wasm.
package main

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strconv"
	"syscall/js"
	"unicode/utf8"
)

type promiseResult struct {
	value js.Value
	err   error
}

func waitForJS(promise js.Value) (js.Value, error) {
	done := make(chan promiseResult, 1)
	resolve := js.FuncOf(func(_ js.Value, args []js.Value) any {
		done <- promiseResult{value: args[0]}
		return nil
	})
	reject := js.FuncOf(func(_ js.Value, args []js.Value) any {
		done <- promiseResult{err: errors.New(args[0].String())}
		return nil
	})
	defer resolve.Release()
	defer reject.Release()
	promise.Call("then", resolve, reject)
	result := <-done
	return result.value, result.err
}

type workerBody struct {
	ctx      context.Context
	exchange js.Value
	chunk    js.Value
	offset   int
	closed   bool
}

func (body *workerBody) Read(dst []byte) (int, error) {
	if err := body.ctx.Err(); err != nil {
		return 0, err
	}
	if len(dst) == 0 {
		return 0, nil
	}
	for body.chunk.IsUndefined() || body.offset == body.chunk.Length() {
		if body.closed {
			return 0, io.EOF
		}
		next, err := waitForJS(body.exchange.Call("read"))
		if err != nil {
			if canceled := body.ctx.Err(); canceled != nil {
				return 0, canceled
			}
			return 0, err
		}
		if next.Get("done").Bool() {
			body.closed = true
			return 0, io.EOF
		}
		body.chunk = next.Get("value")
		body.offset = 0
	}
	n := js.CopyBytesToGo(dst, body.chunk.Call("subarray", body.offset))
	body.offset += n
	return n, nil
}

func (body *workerBody) Close() error {
	body.closed = true
	body.chunk = js.Undefined()
	body.exchange.Call("closeInput")
	return nil
}

type workerWriter struct {
	exchange js.Value
	method   string
	header   http.Header
	sealed   http.Header
	status   int
	sent     bool
}

func (w *workerWriter) Header() http.Header { return w.header }

func (w *workerWriter) WriteHeader(status int) {
	if w.status != 0 {
		return
	}
	if status < 100 || status > 599 {
		panic("HTTP response status outside the Worker range of 100–599")
	}
	// The Fetch response API can express only the final response.
	if status < 200 {
		return
	}
	w.status = status
	w.sealed = w.header.Clone()
}

func (w *workerWriter) commit(first []byte) {
	if w.sent {
		return
	}
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	_, hasType := w.sealed["Content-Type"]
	if len(first) != 0 && !hasType && w.sealed.Get("Content-Encoding") == "" {
		w.sealed.Set("Content-Type", http.DetectContentType(first))
	}
	fields := make([]any, 0, len(w.sealed))
	for key, values := range w.sealed {
		for _, value := range values {
			// workerd exposes UTF-8 header values, including non-ASCII text. An
			// invalid Go byte string would be silently changed by syscall/js.
			if !utf8.ValidString(value) {
				panic("Go response header contains invalid UTF-8")
			}
			fields = append(fields, []any{key, value})
		}
	}
	w.exchange.Call("commit", w.status, fields)
	w.sent = true
}

// Flush commits headers even before the first body byte.
func (w *workerWriter) Flush() { w.commit(nil) }

func (w *workerWriter) Write(data []byte) (int, error) {
	if len(data) == 0 {
		w.WriteHeader(http.StatusOK)
		return 0, nil
	}
	if w.status == http.StatusNoContent || w.status == http.StatusNotModified {
		return 0, http.ErrBodyNotAllowed
	}
	w.commit(data)
	if w.method == http.MethodHead || w.status == http.StatusResetContent {
		return len(data), nil
	}
	// Limit the copy across the Wasm boundary and wait for the JS reader before reusing it.
	const chunkSize = 32 * 1024
	written := 0
	for written < len(data) {
		n := len(data) - written
		if n > chunkSize {
			n = chunkSize
		}
		chunk := js.Global().Get("Uint8Array").New(n)
		js.CopyBytesToJS(chunk, data[written:written+n])
		if _, err := waitForJS(w.exchange.Call("write", chunk)); err != nil {
			return written, err
		}
		written += n
	}
	return written, nil
}

func runGoRoutes(routes map[string]http.Handler) {
	x := js.Global().Get("upwindHTTP")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	onCancel := js.FuncOf(func(_ js.Value, _ []js.Value) any {
		cancel()
		return nil
	})
	defer onCancel.Release()
	x.Call("onCancel", onCancel)
	var body io.ReadCloser = http.NoBody
	if x.Get("hasBody").Bool() {
		body = &workerBody{ctx: ctx, exchange: x}
	}
	defer body.Close()
	method := x.Get("method").String()
	req, err := http.NewRequestWithContext(ctx, method, x.Get("url").String(), body)
	if err != nil {
		panic(err)
	}
	// The platform passes a full URL, but a server-side net/http request carries the
	// origin-form request target in URL and RequestURI, with the authority kept in Host.
	req.RequestURI = req.URL.RequestURI()
	req.URL.Scheme = ""
	req.URL.Host = ""
	req.URL.Fragment = ""
	req.URL.RawFragment = ""
	headers := x.Get("headers")
	for i := 0; i < headers.Length(); i++ {
		field := headers.Index(i)
		req.Header.Add(field.Index(0).String(), field.Index(1).String())
	}
	if host := req.Header.Get("Host"); host != "" {
		req.Host = host
	}
	req.Header.Del("Host")
	if n, err := strconv.ParseInt(req.Header.Get("Content-Length"), 10, 64); err == nil && n >= 0 {
		req.ContentLength = n
	} else if body != http.NoBody {
		req.ContentLength = -1
	}
	w := &workerWriter{exchange: x, method: method, header: make(http.Header)}
	if handler := routes[x.Get("routeId").String()]; handler != nil {
		handler.ServeHTTP(w, req)
	} else {
		http.NotFound(w, req)
	}
	w.commit(nil)
}
