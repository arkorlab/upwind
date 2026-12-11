package gate

import (
	"net/http"
	"nextjs.org/go/proxy"
)

var Config = proxy.Config{Matcher: []proxy.Matcher{
	{Source: "/probe/:path*", Has: []proxy.Condition{{Type: "header", Key: "x-run", Value: "yes"}}},
	{Source: "/cookie-gate", Has: []proxy.Condition{{Type: "cookie", Key: "gate", Value: "one"}}},
}}

func Proxy(w http.ResponseWriter, r *http.Request) { respond(w, r) }
