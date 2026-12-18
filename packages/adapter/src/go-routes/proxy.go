package main

import (
	"encoding/binary"
	"errors"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

// Include Next's MIT notice in each distributable Wasm module that contains its
// wrapper. A custom section survives JS packaging without adding runtime data.
func appendNextLicense(wasmPath, templates string) error {
	license, err := os.ReadFile(filepath.Join(templates, "go-routes", "templates", "LICENSE.next.txt"))
	if err != nil {
		return err
	}
	const name = "license"
	payload := binary.AppendUvarint(nil, uint64(len(name)))
	payload = append(payload, name...)
	payload = append(payload, license...)
	section := binary.AppendUvarint([]byte{0}, uint64(len(payload)))
	f, err := os.OpenFile(wasmPath, os.O_WRONLY|os.O_APPEND, 0)
	if err != nil {
		return err
	}
	_, err = f.Write(append(section, payload...))
	return errors.Join(err, f.Close())
}

type proxySource struct {
	SourcePage            string
	BasePath              string
	SkipProxyURLNormalize bool
}

type conditionNames struct {
	Headers []string `json:"conditionHeaders"`
	Cookies []string `json:"conditionCookies"`
}

// The two templates are unchanged from vercel/next.js v16.5.3
// (crates/next-api/src/templates), identical in v16.5.1 and v16.5.2. v16.5.0, rc.5 and rc.6 differ
// only in the handler's comment, which names the Go SDK by its old module path. See
// templates/LICENSE.next.txt.
func readProxyTemplate(templates, name string) (string, error) {
	data, err := os.ReadFile(filepath.Join(templates, "go-routes", "templates", name+".go.tmpl"))
	return string(data), err
}

func (c *compiler) addProxy(proxy proxySource, dir, templates string) (string, conditionNames, error) {
	var names conditionNames
	alias, pkg, err := c.mapPackage(dir, "proxy.go")
	if err != nil {
		return "", names, err
	}
	names, err = proxyConditionNames(filepath.Join(dir, "proxy.go"))
	if err != nil {
		return "", names, err
	}
	source, err := readProxyTemplate(templates, "go_proxy_handler")
	if err != nil {
		return "", names, err
	}
	source = strings.NewReplacer(
		"__NEXT_GO_PACKAGE__", pkg.Name,
		"const nextGoSkipProxyURLNormalize = false", "const nextGoSkipProxyURLNormalize = "+strconv.FormatBool(proxy.SkipProxyURLNormalize),
		`const nextGoProxyBasePath = ""`, "const nextGoProxyBasePath = "+strconv.Quote(proxy.BasePath),
	).Replace(source)
	if err := c.generate(path.Join(alias, "zz_next_route_handler.go"), source); err != nil {
		return "", names, err
	}
	alias, err = c.importableHandler(alias)
	return alias, names, err
}

// Next validates Config as nested struct/slice literals before calling its adapter.
// Only the declaration in proxy.go participates. Its conditions, unlike the public
// matcher table, do not contain the extra guards Next adds for its own routing.
func proxyConditionNames(filename string) (conditionNames, error) {
	names := conditionNames{Headers: []string{}, Cookies: []string{}}
	f, err := parser.ParseFile(token.NewFileSet(), filename, nil, parser.SkipObjectResolution)
	if err != nil {
		return names, err
	}
	config, err := proxyConfig(f)
	if err != nil || config == nil {
		return names, err
	}
	ast.Inspect(config, func(node ast.Node) bool {
		if lit, ok := node.(*ast.CompositeLit); ok && err == nil {
			err = names.addLiteral(lit)
		}
		return err == nil
	})
	if err != nil {
		return names, fmt.Errorf("%s: %w", filename, err)
	}
	slices.Sort(names.Headers)
	slices.Sort(names.Cookies)
	names.Headers = slices.Compact(names.Headers)
	names.Cookies = slices.Compact(names.Cookies)
	return names, nil
}

func proxyConfig(file *ast.File) (ast.Expr, error) {
	for _, decl := range file.Decls {
		vars, ok := decl.(*ast.GenDecl)
		if !ok || vars.Tok != token.VAR {
			continue
		}
		for _, spec := range vars.Specs {
			v := spec.(*ast.ValueSpec)
			i := slices.IndexFunc(v.Names, func(id *ast.Ident) bool { return id.Name == "Config" })
			if i < 0 {
				continue
			}
			if i >= len(v.Values) {
				return nil, fmt.Errorf("expected a static Config literal in proxy.go")
			}
			return v.Values[i], nil
		}
	}
	return nil, nil
}

// Only the Condition structures have Type/Key fields in Next's validated Config.
func (names *conditionNames) addLiteral(lit *ast.CompositeLit) error {
	var kind, key string
	for _, element := range lit.Elts {
		field, ok := element.(*ast.KeyValueExpr)
		if !ok {
			continue
		}
		id, ok := field.Key.(*ast.Ident)
		if !ok || (id.Name != "Type" && id.Name != "Key") {
			continue
		}
		literal, ok := ast.Unparen(field.Value).(*ast.BasicLit)
		if !ok || literal.Kind != token.STRING {
			return fmt.Errorf("condition %s must be a literal string", id.Name)
		}
		text, err := strconv.Unquote(literal.Value)
		if err != nil {
			return err
		}
		if id.Name == "Type" {
			kind = text
		} else {
			key = text
		}
	}
	switch kind {
	case "header":
		names.Headers = append(names.Headers, strings.ToLower(key))
	case "cookie":
		names.Headers = append(names.Headers, "cookie")
		names.Cookies = append(names.Cookies, key)
	}
	return nil
}

func quotedList(names []string) string {
	var b strings.Builder
	for _, name := range names {
		b.WriteString(strconv.Quote(name))
		b.WriteByte(',')
	}
	return b.String()
}

func (c *compiler) addConditionGuard(entry, templates string, names conditionNames) error {
	source, err := readProxyTemplate(templates, "go_adapter_conditions")
	if err != nil {
		return err
	}
	source = strings.NewReplacer(
		"// __NEXT_GO_PROXY_CONDITION_HEADERS__", quotedList(names.Headers),
		"// __NEXT_GO_PROXY_CONDITION_COOKIES__", quotedList(names.Cookies),
	).Replace(source)
	// Same adapter trust boundary as Next's PORT server, applied before the
	// request is handed to either kind of Go entrypoint.
	source += `
func guarded(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !nextGoValidConditionHeaders(r) {
			http.Error(w, "Go proxy conditions require unambiguous request headers", http.StatusBadRequest)
			return
		}
		for name := range r.Header {
			if strings.HasPrefix(strings.ToLower(name), "x-next-internal-") {
				delete(r.Header, name)
			}
		}
		next.ServeHTTP(w, r)
	})
}
`
	return c.generate(path.Join(entry, "guard.go"), source)
}
