// Command build recompiles the Go sources selected by the Next.js adapter for js/wasm.
// The overlay adds virtual packages without writing files into the application's Go module.
package main

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"go/ast"
	"go/build"
	"go/parser"
	"go/token"
	"go/version"
	"io/fs"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
)

type route struct{ ID, Pathname, SourcePage string }
type plan struct {
	Routes                                         []route
	Proxy                                          *proxySource
	Guard                                          *conditionNames
	ProjectDir, TurbopackRoot, WasmPath, Templates string
}
type compiler struct {
	target                           build.Context
	work, root, module, originalRoot string
	files                            map[string]string
}

func main() {
	if err := compile(os.Args[1]); err != nil {
		fmt.Fprintln(os.Stderr, "Go Route Handler:", err)
		os.Exit(1)
	}
}

func compile(planFile string) error {
	var spec plan
	data, err := os.ReadFile(planFile)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(data, &spec); err != nil {
		return err
	}
	if len(spec.Routes) == 0 && spec.Proxy == nil {
		return errors.New("expected at least one Go entrypoint")
	}
	if spec.Proxy != nil && len(spec.Routes) != 0 {
		return errors.New("a Go proxy and Go routes compile into separate modules")
	}
	work := filepath.Dir(planFile)
	app := filepath.Join(spec.ProjectDir, "app")
	if _, err := os.Stat(app); errors.Is(err, fs.ErrNotExist) {
		app = filepath.Join(spec.ProjectDir, "src", "app")
	} else if err != nil {
		return err
	}

	if spec.TurbopackRoot == "" {
		spec.TurbopackRoot = spec.ProjectDir
	}
	slices.SortFunc(spec.Routes, func(a, b route) int { return strings.Compare(a.ID, b.ID) })
	sources := make([]string, len(spec.Routes))
	moduleRoot := ""
	for i, output := range spec.Routes {
		source := strings.TrimPrefix(output.SourcePage, "/") + ".go"
		if !fs.ValidPath(source) || path.Base(source) != "route.go" || strings.Contains(source, `\`) {
			return fmt.Errorf("invalid sourcePage %q", output.SourcePage)
		}
		source = filepath.Join(app, filepath.FromSlash(source))
		sources[i] = filepath.Dir(source)
		root, err := findModule(sources[i], spec.TurbopackRoot)
		if err != nil {
			return err
		}
		if i != 0 && root != moduleRoot {
			return errors.New("all Go routes must share a Go module, or all omit go.mod")
		}
		moduleRoot = root
	}

	var proxyDir string
	if spec.Proxy != nil {
		switch spec.Proxy.SourcePage {
		case "/proxy":
			proxyDir = spec.ProjectDir
		case "/src/proxy":
			proxyDir = filepath.Join(spec.ProjectDir, "src")
		default:
			return fmt.Errorf("invalid Go proxy sourcePage %q", spec.Proxy.SourcePage)
		}
		moduleRoot, err = findModule(proxyDir, spec.TurbopackRoot)
		if err != nil {
			return err
		}
	}
	c := compiler{work: work, root: moduleRoot, originalRoot: moduleRoot, files: map[string]string{}}
	if moduleRoot == "" {
		c.root, c.originalRoot, c.module = filepath.Join(work, "module"), spec.ProjectDir, "upwind.local/routes"
		if err := os.Mkdir(c.root, 0755); err != nil {
			return err
		}
		language := strings.TrimPrefix(version.Lang(runtime.Version()), "go")
		if err := os.WriteFile(filepath.Join(c.root, "go.mod"), []byte("module "+c.module+"\n\ngo "+language+"\n"), 0644); err != nil {
			return err
		}
	} else {
		out, err := c.goCommand("list", "-mod=readonly", "-m", "-f", "{{.Path}}").Output()
		if err != nil {
			return fmt.Errorf("reading Go module at %s: %w", moduleRoot, err)
		}
		c.module = strings.TrimSpace(string(out))
	}
	// go/build.Default carries host architecture feature tags even after changing GOARCH.
	// Ask the selected compiler which target tags it will actually use for its sibling files.
	cmd := c.goCommand("list", "-mod=readonly", "-find", "-f", `{{join context.ToolTags ","}}`, "unsafe")
	targetEnv := append(os.Environ(), "GOOS=js", "GOARCH=wasm", "CGO_ENABLED=0")
	cmd.Env = targetEnv
	tags, err := cmd.Output()
	if err != nil {
		return fmt.Errorf("reading js/wasm Go build context: %w", err)
	}
	c.target = build.Default
	c.target.GOOS, c.target.GOARCH, c.target.CgoEnabled = "js", "wasm", false
	c.target.ToolTags = strings.Split(strings.TrimSpace(string(tags)), ",")
	const entry = "_upwind_go_entry"
	const dispatch = "_upwind_go_dispatch"
	if err := c.mapFile(dispatch+"/dispatch.go", filepath.Join(spec.Templates, "go-routes", "dispatch", "dispatch.go")); err != nil {
		return err
	}
	if err := c.mapFile(entry+"/guest.go", filepath.Join(spec.Templates, "go-http", "guest.go")); err != nil {
		return err
	}

	var imports, table strings.Builder
	if spec.Proxy != nil {
		pkg, names, err := c.addProxy(*spec.Proxy, proxyDir, spec.Templates)
		if err != nil {
			return fmt.Errorf("proxy.go (%s): %w", proxyDir, err)
		}
		spec.Guard = &names
		fmt.Fprintf(&imports, "proxy %q\n", c.module+"/"+pkg)
		table.WriteString(`"/_middleware": guarded(proxy.NextInternalGoHandler(false)),`)
	}
	if spec.Guard != nil {
		if err := c.addConditionGuard(entry, spec.Templates, *spec.Guard); err != nil {
			return err
		}
	}
	for i, output := range spec.Routes {
		pkg, err := c.addRoute(output, sources[i], c.module+"/"+dispatch)
		if err != nil {
			return fmt.Errorf("%s (%s): %w", output.ID, sources[i], err)
		}
		fmt.Fprintf(&imports, "r%d %q\n", i, c.module+"/"+pkg)
		handler := fmt.Sprintf("r%d.NextInternalGoHandler()", i)
		if spec.Guard != nil {
			handler = "guarded(" + handler + ")"
		}
		fmt.Fprintf(&table, "%q: %s,\n", output.ID, handler)
	}
	mainSource := fmt.Sprintf(`package main

import (
	"net/http"
	%s
)

func main() {
	runGoRoutes(map[string]http.Handler{
		%s
	})
}
`, imports.String(), table.String())
	if err := c.generate(entry+"/main.go", mainSource); err != nil {
		return err
	}
	overlay, err := json.Marshal(struct{ Replace map[string]string }{c.files})
	if err != nil {
		return err
	}
	overlayPath := filepath.Join(work, "overlay.json")
	if err := os.WriteFile(overlayPath, overlay, 0644); err != nil {
		return err
	}
	// "go build -o" publishes the final executable only after all packages compile.
	cmd = c.goCommand("build", "-mod=readonly", "-buildvcs=false", "-trimpath", "-ldflags=-s -w", "-overlay", overlayPath, "-o", spec.WasmPath, "./"+entry)
	cmd.Env = targetEnv
	cmd.Stdout, cmd.Stderr = os.Stderr, os.Stderr
	if err := cmd.Run(); err != nil {
		return err
	}
	glue := filepath.Join(runtime.GOROOT(), "lib", "wasm", "wasm_exec.js")
	if _, err := os.Stat(glue); err != nil {
		return err
	}
	names := conditionNames{Headers: []string{}, Cookies: []string{}}
	if spec.Guard != nil {
		if err := appendNextLicense(spec.WasmPath, spec.Templates); err != nil {
			return err
		}
		names = *spec.Guard
	}
	return json.NewEncoder(os.Stdout).Encode(struct {
		WasmExecPath string `json:"wasmExecPath"`
		conditionNames
	}{glue, names})
}

func (c *compiler) goCommand(args ...string) *exec.Cmd {
	cmd := exec.Command(filepath.Join(runtime.GOROOT(), "bin", "go"), args...)
	cmd.Dir, cmd.Stderr = c.root, os.Stderr
	return cmd
}

func findModule(dir, boundary string) (string, error) {
	rel, err := filepath.Rel(boundary, dir)
	if err != nil || !filepath.IsLocal(rel) {
		return "", fmt.Errorf("Go route directory %s is outside Turbopack root %s", dir, boundary)
	}
	for {
		if _, err := os.Stat(filepath.Join(dir, "go.mod")); err == nil {
			return dir, nil
		} else if !errors.Is(err, fs.ErrNotExist) {
			return "", err
		}
		if rel == "." {
			return "", nil
		}
		dir = filepath.Dir(dir)
		rel = filepath.Dir(rel)
	}
}

func (c *compiler) mapFile(name, source string) error {
	virtual := filepath.Join(c.root, filepath.FromSlash(name))
	if _, exists := c.files[virtual]; exists {
		return fmt.Errorf("duplicate generated file %s", name)
	}
	if _, err := os.Lstat(virtual); err == nil {
		return fmt.Errorf("generated path already exists: %s", virtual)
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	c.files[virtual] = source
	return nil
}

func (c *compiler) generate(name, source string) error {
	file := filepath.Join(c.work, fmt.Sprintf("generated-%d.go", len(c.files)))
	if err := os.WriteFile(file, []byte(source), 0644); err != nil {
		return err
	}
	return c.mapFile(name, file)
}

func hash(s string) string { sum := sha256.Sum256([]byte(s)); return fmt.Sprintf("%x", sum[:12]) }

func importable(element string) bool {
	if element == "" || element == "vendor" || strings.HasSuffix(element, ".") {
		return false
	}
	for _, r := range element {
		if !((r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || strings.ContainsRune("._~+-", r)) {
			return false
		}
	}
	// Go rejects import path elements that name reserved devices or short names on Windows.
	short, _, _ := strings.Cut(strings.ToUpper(element), ".")
	if slices.Contains([]string{"CON", "PRN", "AUX", "NUL"}, short) {
		return false
	}
	if len(short) == 4 && (short[:3] == "COM" || short[:3] == "LPT") && short[3] >= '1' && short[3] <= '9' {
		return false
	}
	if i := strings.LastIndexByte(short, '~'); i >= 0 && i+1 < len(short) && strings.Trim(short[i+1:], "0123456789") == "" {
		return false
	}
	return true
}

func (c *compiler) mapPackage(dir, entryFile string) (string, *build.Package, error) {
	pkg, err := c.target.ImportDir(dir, 0)
	if err != nil {
		return "", nil, err
	}
	if pkg.Name == "main" || !slices.Contains(pkg.GoFiles, entryFile) {
		return "", nil, fmt.Errorf("expected %s in a non-main package buildable for js/wasm", entryFile)
	}
	if len(pkg.SFiles) != 0 {
		return "", nil, fmt.Errorf("assembly beside %s is unsupported (%s); move the assembly and its headers to an imported Go package", entryFile, strings.Join(pkg.SFiles, ", "))
	}
	relative, err := filepath.Rel(c.originalRoot, dir)
	if err != nil {
		return "", nil, err
	}
	relative = filepath.ToSlash(relative)
	prefix := []string{}
	for _, s := range strings.Split(relative, "/") {
		if !importable(s) {
			break
		}
		prefix = append(prefix, s)
	}
	alias := path.Join(path.Join(prefix...), "_upwind_go_route_"+hash(relative))
	for _, name := range pkg.GoFiles {
		if strings.HasPrefix(name, "zz_next_route_") {
			return "", nil, fmt.Errorf("reserved Go route filename %q", name)
		}
		source := filepath.Join(dir, name)
		info, err := os.Lstat(source)
		if err != nil {
			return "", nil, err
		}
		if !info.Mode().IsRegular() {
			return "", nil, fmt.Errorf("Go route source must be a regular file: %s", source)
		}
		if err := c.mapFile(path.Join(alias, name), source); err != nil {
			return "", nil, err
		}
	}
	if err := c.addEmbeds(dir, alias, pkg.EmbedPatterns); err != nil {
		return "", nil, err
	}
	return alias, pkg, nil
}

func (c *compiler) addRoute(output route, dir, dispatch string) (string, error) {
	alias, pkg, err := c.mapPackage(dir, "route.go")
	if err != nil {
		return "", err
	}
	declarations, err := routeDeclarations(dir, pkg.GoFiles)
	if err != nil {
		return "", err
	}
	source := fmt.Sprintf(`package %[1]s

import (
	%[2]s "net/http"
	%[3]s %[4]q
)

func ParamValues(r *%[2]s.Request, name string) []string {
	return %[3]s.ParamValues(r, name)
}

func NextInternalGoHandler() %[2]s.Handler {
	return %[3]s.Handler(%[5]q, map[string]%[2]s.HandlerFunc{
		%[6]s
	})
}
`, pkg.Name, declarations.alias("http"), declarations.alias("dispatch"), dispatch, output.Pathname, declarations.methods.String())
	if err := c.generate(path.Join(alias, "zz_next_route_handler.go"), source); err != nil {
		return "", err
	}

	return c.importableHandler(alias)
}

// An entrypoint outside a Go internal tree can reach it through a package in its parent.
func (c *compiler) importableHandler(alias string) (string, error) {
	prefix := strings.Split(alias, "/")
	for i := len(prefix) - 1; i >= 0; i-- {
		if prefix[i] != "internal" {
			continue
		}
		shim := path.Join(path.Join(prefix[:i]...), "_upwind_go_shim_"+hash(alias))
		file := fmt.Sprintf("package shim\nimport route %q\nvar NextInternalGoHandler = route.NextInternalGoHandler\n", c.module+"/"+alias)
		if err := c.generate(shim+"/shim.go", file); err != nil {
			return "", err
		}
		alias = shim
	}
	return alias, nil
}

type declarations struct {
	names   map[string]bool
	methods strings.Builder
}

func (d *declarations) alias(name string) string {
	for d.names[name] {
		name += "_"
	}
	return name
}

func routeDeclarations(dir string, files []string) (*declarations, error) {
	d := &declarations{names: make(map[string]bool)}
	for _, name := range files {
		source, err := parser.ParseFile(token.NewFileSet(), filepath.Join(dir, name), nil, parser.SkipObjectResolution)
		if err != nil {
			return nil, err
		}
		for _, decl := range source.Decls {
			switch node := decl.(type) {
			case *ast.GenDecl:
				for _, spec := range node.Specs {
					switch s := spec.(type) {
					case *ast.TypeSpec:
						d.names[s.Name.Name] = true
					case *ast.ValueSpec:
						for _, id := range s.Names {
							d.names[id.Name] = true
						}
					}
				}
			case *ast.FuncDecl:
				if node.Recv != nil {
					continue
				}
				id := node.Name.Name
				d.names[id] = true
				if name != "route.go" {
					continue
				}
				switch id {
				case "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS":
					d.methods.WriteString(strconv.Quote(id) + ":" + id + ",")
				}
			}
		}
	}
	return d, nil
}

func (c *compiler) addEmbeds(dir, alias string, patterns []string) error {
	if len(patterns) == 0 {
		return nil
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer root.Close()
	tree := root.FS()
	for _, pattern := range patterns {
		glob := strings.TrimPrefix(pattern, "all:")
		if !fs.ValidPath(glob) {
			return fmt.Errorf("invalid go:embed pattern %q", pattern)
		}
		matches, err := fs.Glob(tree, glob)
		if err != nil {
			return err
		}
		for _, match := range matches {
			err := fs.WalkDir(tree, match, func(name string, entry fs.DirEntry, err error) error {
				if err != nil {
					return err
				}
				if entry.IsDir() {
					if name != match && !strings.HasPrefix(pattern, "all:") && (strings.HasPrefix(entry.Name(), ".") || strings.HasPrefix(entry.Name(), "_")) {
						return fs.SkipDir
					}
					if entry.Name() == ".git" || entry.Name() == ".hg" || entry.Name() == ".svn" || entry.Name() == ".bzr" {
						return fs.SkipDir
					}
					if _, err := fs.Stat(tree, path.Join(name, "go.mod")); err == nil {
						return fs.SkipDir
					}
					return nil
				}
				if !entry.Type().IsRegular() {
					return nil
				}
				virtual := filepath.Join(c.root, filepath.FromSlash(path.Join(alias, name)))
				// Multiple embed patterns and selected Go sources can reference the same file.
				if _, ok := c.files[virtual]; ok {
					return nil
				}
				return c.mapFile(path.Join(alias, name), filepath.Join(dir, filepath.FromSlash(name)))
			})
			if err != nil {
				return err
			}
		}
	}
	return nil
}
