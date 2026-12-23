package identicon

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"net/url"
	"runtime"
	"strings"
	"testing"
)

func requestIcon(seed string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	r := httptest.NewRequest(http.MethodGet, "/api/identicon?seed="+url.QueryEscape(seed), nil)
	GET(w, r)
	return w
}

func TestRuntimeAndPNG(t *testing.T) {
	w := requestIcon("風")
	if w.Code != http.StatusOK || w.Header().Get("Content-Type") != "image/png" {
		t.Fatalf("unexpected response: %d, %v", w.Code, w.Header())
	}
	if w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("X-Go-Version") != runtime.Version() || w.Header().Get("X-Go-Target") != runtime.GOOS+"/"+runtime.GOARCH {
		t.Fatalf("missing runtime evidence: %v", w.Header())
	}
	icon, err := png.Decode(bytes.NewReader(w.Body.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	if icon.Bounds() != image.Rect(0, 0, 224, 224) {
		t.Fatalf("unexpected image bounds: %v", icon.Bounds())
	}
	if icon.At(112, 112) == icon.At(0, 0) {
		t.Fatal("expected a visible mark in the center")
	}
	for y := 0; y < 224; y++ {
		for x := 0; x < 112; x++ {
			if icon.At(x, y) != icon.At(223-x, y) {
				t.Fatalf("asymmetric pixels at (%d, %d)", x, y)
			}
		}
	}
	if !bytes.Equal(w.Body.Bytes(), requestIcon("　風\t").Body.Bytes()) {
		t.Fatal("the same trimmed seed produced a different PNG")
	}
	if bytes.Equal(w.Body.Bytes(), requestIcon("wind").Body.Bytes()) {
		t.Fatal("the two example seeds produced the same PNG")
	}
}

func TestSeedBoundaries(t *testing.T) {
	if got := requestIcon(strings.Repeat("🌱", 64)).Code; got != http.StatusOK {
		t.Fatalf("64 Unicode code points returned %d", got)
	}
	for _, seed := range []string{"", " \t　", "\xff", strings.Repeat("a", 65), strings.Repeat("🌱", 65)} {
		w := requestIcon(seed)
		if w.Code != http.StatusBadRequest || w.Header().Get("Content-Type") != "application/json" {
			t.Fatalf("invalid seed %q returned %d, %v, %q", seed, w.Code, w.Header(), w.Body.String())
		}
		var payload map[string]string
		if err := json.Unmarshal(w.Body.Bytes(), &payload); err != nil || payload["error"] != "invalid_seed" {
			t.Fatalf("invalid seed %q returned %q", seed, w.Body.String())
		}
	}
}
