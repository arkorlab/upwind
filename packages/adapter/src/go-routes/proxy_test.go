package main

import (
	"bytes"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestProxyConditionNames(t *testing.T) {
	dir := t.TempDir()
	// Next only uses Config in proxy.go. Its emitted matchers also have synthetic
	// conditions for revalidation and duplicate cookies, absent from this declaration.
	put(t, dir, "proxy.go", `package proxy
var unused = Condition{Type: "header", Key: "ignored"}
var Config = p.Config{Matcher: []p.Matcher{
	{Source:"/one", Has: []p.Condition{{Type:"header", Key:"X-MODE"}, {Type:"host", Value:"site.example"}}},
	{Source:"/two", Missing: []p.Condition{p.Condition{Type:"cookie", Key:"Session"}, {Key:"x-mode", Type:"header"}, {Type:"query", Key:"demo"}}},
}}
`)
	file := filepath.Join(dir, "proxy.go")
	names, err := proxyConditionNames(file)
	if err != nil || !slices.Equal(names.Headers, []string{"cookie", "x-mode"}) || !slices.Equal(names.Cookies, []string{"Session"}) {
		t.Fatalf("got %+v, %v", names, err)
	}
	put(t, dir, "proxy.go", "package proxy\n")
	names, err = proxyConditionNames(file)
	if err != nil || len(names.Cookies)+len(names.Headers) != 0 {
		t.Fatalf("default matcher has no declared conditions: got %+v, %v", names, err)
	}
}

func TestCompileGoProxy(t *testing.T) {
	for _, sourcePage := range []string{"/proxy", "/src/proxy"} {
		t.Run(sourcePage, func(t *testing.T) {
			base := t.TempDir()
			dir := filepath.Join(base, filepath.Dir(sourcePage[1:]))
			put(t, base, "go.mod", "module example.com/proxy\n\ngo 1.24\n")
			put(t, base, "internal/text/message.go", "package text\nconst Value = \"ok\"\n")
			put(t, dir, "proxy.go", `package guard
import ("net/http"; "example.com/proxy/internal/text")
func Proxy(w http.ResponseWriter,r *http.Request) { w.Write([]byte(label+text.Value)) }
`)
			put(t, dir, "helper_js.go", "package guard\nimport _ \"embed\"\n//go:embed data.txt\nvar label string")
			put(t, dir, "helper_linux.go", "package guard\nfunc invalid(){doesNotCompile()}\n")
			put(t, dir, "data.txt", "embedded")
			wasm, err := compileFixture(t, plan{
				Proxy:      &proxySource{SourcePage: sourcePage, BasePath: "/base", SkipProxyURLNormalize: true},
				ProjectDir: base, TurbopackRoot: base,
			})
			if err != nil {
				t.Fatal(err)
			}
			license, err := os.ReadFile("templates/LICENSE.next.txt")
			if err != nil {
				t.Fatal(err)
			}
			data, err := os.ReadFile(wasm)
			if err != nil || !bytes.HasSuffix(data, license) {
				t.Fatalf("compiled proxy does not carry the upstream license: %v", err)
			}
			if _, err := os.Stat(filepath.Join(dir, "zz_next_route_handler.go")); !os.IsNotExist(err) {
				t.Fatalf("unexpected source-tree wrapper: %v", err)
			}
		})
	}
}
