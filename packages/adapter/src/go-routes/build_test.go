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
	return compileFixture(t, plan{Routes: routes, ProjectDir: project, TurbopackRoot: root})
}

func compileFixture(t *testing.T, spec plan) (string, error) {
	t.Helper()
	t.Setenv("GO111MODULE", "on")
	t.Setenv("GOWORK", "off")
	t.Setenv("GOPROXY", "off")
	work := t.TempDir()
	_, file, _, _ := runtime.Caller(0)
	spec.WasmPath = filepath.Join(work, "out.wasm")
	spec.Templates = filepath.Dir(filepath.Dir(file))
	bytes, err := json.Marshal(spec)
	if err != nil {
		t.Fatal(err)
	}
	put(t, work, "plan.json", string(bytes))
	return spec.WasmPath, compile(filepath.Join(work, "plan.json"))
}

func TestCompileModule(t *testing.T) {
	base := t.TempDir()
	const mod = "module example.com/site\n\ngo 1.24\n\nrequire nextjs.org/go v0.0.0\nreplace nextjs.org/go => ./sdk\n"
	put(t, base, "go.mod", mod)
	put(t, base, "sdk/go.mod", "module nextjs.org/go\n\ngo 1.21\n")
	put(t, base, "sdk/proxy/sdk.go", "package proxy\nconst Name = \"proxy\"\n")
	put(t, base, "src/app/internal/msg/msg.go", "package msg\nconst Label = \"ok\"\n")
	put(t, base, "dep/value_wasm.go", "package dep\nfunc Value() int64\n")
	put(t, base, "dep/value.h", "#define VALUE 42\n")
	put(t, base, "dep/value_wasm.s", `#include "textflag.h"
#include "value.h"
TEXT ·Value(SB),NOSPLIT,$0-8
	Get SP
	I64Const $VALUE
	I64Store ret+0(FP)
	RET
`)
	const dir = "src/app/(group)/posts/[...slug]/"
	put(t, base, dir+"route.go", `package route
import ("net/http"; _ "embed")
//go:embed files
var label string
func GET(w http.ResponseWriter,r *http.Request){ w.Write([]byte(label+message()+ParamValues(r,"slug")[0])) }
`)
	put(t, base, dir+"aliases.go", "package route\nvar dispatch int\ntype dispatch_ struct{}\n")
	put(t, base, dir+"helper_js.go", `//go:build !amd64.v1

package route
import ("example.com/site/src/app/internal/msg"; "example.com/site/dep"; "fmt"; "nextjs.org/go/proxy")
func message() string { return fmt.Sprint(msg.Label, proxy.Name, dep.Value()) }
// A method in a sibling is not registered by Next.js.
func DELETE() {}
`)
	put(t, base, dir+"helper_linux.go", "package route\nfunc invalid(){ doesNotCompile() }\n")
	put(t, base, dir+"files/vendor/note.txt", "embedded")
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
	// Next.js can emit these routes from a Go 1.18 application. The overlaid
	// packages inherit this language version even under a newer toolchain.
	put(t, root, "go.mod", "module example.com/monorepo\n\ngo 1.18\n")
	put(t, root, "shared/message.go", "package shared\nconst Message = \"one\"\n")
	put(t, app, "app/route.go", `package route
import ("net/http"; "example.com/monorepo/shared")
func GET(w http.ResponseWriter, r *http.Request){w.Write([]byte(shared.Message))}
`)
	if _, err := buildFixture(t, app, root, route{"/", "/", "/route"}); err != nil {
		t.Fatal(err)
	}
}

func TestFindModuleStopsAtEquivalentBoundary(t *testing.T) {
	outside := t.TempDir()
	put(t, outside, "go.mod", "module example.com/outside\n")
	root := filepath.Join(outside, "root")
	dir := filepath.Join(root, "app")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	// Rel also considers differently cased drive paths equivalent on Windows.
	boundary := root + string(filepath.Separator)
	if runtime.GOOS == "windows" {
		boundary = strings.ToUpper(boundary)
	}
	if got, err := findModule(dir, boundary); err != nil || got != "" {
		t.Fatalf("expected no module inside root, got %q, %v", got, err)
	}
	put(t, root, "go.mod", "module example.com/inside\n")
	if got, err := findModule(dir, boundary); err != nil || got != root {
		t.Fatalf("failed to include root module: %q, %v", got, err)
	}
}

func TestGoRouteAssemblyDiagnostic(t *testing.T) {
	base := t.TempDir()
	put(t, base, "app/route.go", "package route\nimport \"net/http\"\nfunc GET(w http.ResponseWriter, r *http.Request){}\n")
	put(t, base, "app/value_wasm.s", "// target-specific route sibling\n")
	_, err := buildFixture(t, base, base, route{"/", "/", "/route"})
	if err == nil || !strings.Contains(err.Error(), "value_wasm.s") || !strings.Contains(err.Error(), "imported Go package") {
		t.Fatalf("unexpected diagnostic: %v", err)
	}
}
