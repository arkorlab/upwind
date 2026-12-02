package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func put(t *testing.T, root, name, data string) {
	t.Helper()
	file := filepath.Join(root, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(file), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(data), 0644); err != nil {
		t.Fatal(err)
	}
}

func buildFixture(t *testing.T, project, root string, routes ...route) (string, error) {
	t.Helper()
	t.Setenv("GO111MODULE", "on")
	t.Setenv("GOWORK", "off")
	t.Setenv("GOPROXY", "off")
	work := t.TempDir()
	_, file, _, _ := runtime.Caller(0)
	spec := plan{Routes: routes, ProjectDir: project, TurbopackRoot: root, WasmPath: filepath.Join(work, "out.wasm"), Templates: filepath.Dir(filepath.Dir(file))}
	bytes, err := json.Marshal(spec)
	if err != nil {
		t.Fatal(err)
	}
	put(t, work, "plan.json", string(bytes))
	return spec.WasmPath, compile(filepath.Join(work, "plan.json"))
}

func TestCompileModule(t *testing.T) {
	base := t.TempDir()
	const mod = "module example.com/site\n\ngo 1.24\n\nrequire next/go v0.0.0\nreplace next/go => ./sdk\n"
	put(t, base, "go.mod", mod)
	put(t, base, "sdk/go.mod", "module next/go\n\ngo 1.21\n")
	put(t, base, "sdk/proxy/sdk.go", "package proxy\nconst Name = \"proxy\"\n")
	put(t, base, "src/app/internal/msg/msg.go", "package msg\nconst Label = \"ok\"\n")
	const dir = "src/app/(group)/posts/[...slug]/"
	put(t, base, dir+"route.go", `package route
import ("net/http"; _ "embed")
//go:embed files/*
var label string
func GET(w http.ResponseWriter,r *http.Request){ w.Write([]byte(label+message()+ParamValues(r,"slug")[0])) }
`)
	put(t, base, dir+"helper_js.go", `//go:build !amd64.v1

package route
import ("example.com/site/src/app/internal/msg"; "next/go/proxy")
func message() string { return msg.Label + proxy.Name }
// A method in a sibling is not registered by Next.js.
func DELETE() {}
`)
	put(t, base, dir+"helper_linux.go", "package route\nfunc invalid(){ doesNotCompile() }\n")
	put(t, base, dir+"files/note.txt", "embedded")
	put(t, base, "src/app/internal/hidden/route.go", `package route
import "net/http"
func POST(w http.ResponseWriter,r *http.Request){}
`)
	wasm, err := buildFixture(t, base, base, route{"/posts/[...slug]", "/base/posts/[...slug]", "/(group)/posts/[...slug]/route"}, route{"/internal/hidden", "/base/internal/hidden", "/internal/hidden/route"})
	if err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(wasm)
	if err != nil || !bytes.HasPrefix(b, []byte{0, 'a', 's', 'm'}) {
		t.Fatalf("expected wasm executable, err=%v", err)
	}
	if b, err = os.ReadFile(filepath.Join(base, "go.mod")); err != nil || string(b) != mod {
		t.Fatalf("app go.mod changed: %s, %v", b, err)
	}
	if _, err = os.Stat(filepath.Join(base, "_upwind_go_entry")); !os.IsNotExist(err) {
		t.Fatalf("unexpected source-tree entrypoint: %v", err)
	}
}

func TestCompileWithoutGoMod(t *testing.T) {
	outside := t.TempDir()
	base := filepath.Join(outside, "site")
	put(t, outside, "go.mod", "invalid module above the configured Turbopack root\n")
	put(t, base, "app/route.go", `package health
import "net/http"
func GET(w http.ResponseWriter, r *http.Request){}
`)
	if _, err := buildFixture(t, base, base, route{"/", "/", "/route"}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(base, "go.mod")); !os.IsNotExist(err) {
		t.Fatalf("unexpected module in source tree: %v", err)
	}
}

func TestConflictingModules(t *testing.T) {
	base := t.TempDir()
	for _, name := range []string{"first", "second"} {
		put(t, base, "app/"+name+"/go.mod", "module example.com/"+name+"\n\ngo 1.24\n")
	}
	_, err := buildFixture(t, base, base, route{"/a", "/a", "/first/route"}, route{"/b", "/b", "/second/route"})
	if err == nil || !strings.Contains(err.Error(), "share a Go module") {
		t.Fatalf("unexpected diagnostic: %v", err)
	}
}

func TestNestedWorkspaceModule(t *testing.T) {
	root := t.TempDir()
	app := filepath.Join(root, "apps", "site")
	put(t, root, "go.mod", "module example.com/monorepo\n\ngo 1.24\n")
	put(t, root, "shared/message.go", "package shared\nconst Message = \"one\"\n")
	put(t, app, "app/route.go", `package route
import ("net/http"; "example.com/monorepo/shared")
func GET(w http.ResponseWriter, r *http.Request){w.Write([]byte(shared.Message))}
`)
	if _, err := buildFixture(t, app, root, route{"/", "/", "/route"}); err != nil {
		t.Fatal(err)
	}
}
