package dispatch

import (
	"bytes"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestMultipartCleanupAfterDynamicHandler(t *testing.T) {
	t.Setenv("TMPDIR", t.TempDir())
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	part, err := form.CreateFormFile("upload", "part.bin")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = io.WriteString(part, "multipart data"); err != nil {
		t.Fatal(err)
	}
	if err := form.Close(); err != nil {
		t.Fatal(err)
	}
	var name string
	handler := Handler("/upload/[id]", map[string]http.HandlerFunc{"POST": func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseMultipartForm(1); err != nil {
			t.Fatal(err)
		}
		file, _, err := r.FormFile("upload")
		if err != nil {
			t.Fatal(err)
		}
		defer file.Close()
		name = file.(*os.File).Name()
	}})
	r := httptest.NewRequest("POST", "/upload/one", &body)
	r.Header.Set("Content-Type", form.FormDataContentType())
	handler.ServeHTTP(httptest.NewRecorder(), r)
	if filepath.Dir(name) != os.TempDir() {
		t.Fatalf("expected spill to %s, got %s", os.TempDir(), name)
	}
	if _, err := os.Stat(name); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected spill file to have been removed, got %v", err)
	}
}
