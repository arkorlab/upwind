package plain

import (
	_ "embed"
	"example.com/next-go-routes/internal/message"
)

// The native compiler embeds nested asset directories named vendor.
//
//go:embed assets
var greeting string

func text() string { return message.Text(greeting) }
