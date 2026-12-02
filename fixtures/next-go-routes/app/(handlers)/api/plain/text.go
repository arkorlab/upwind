package plain

import (
	_ "embed"
	"example.com/next-go-routes/internal/message"
)

//go:embed hello.txt
var greeting string

func text() string { return message.Text(greeting) }
