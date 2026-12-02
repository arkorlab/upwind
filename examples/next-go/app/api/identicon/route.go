package identicon

import (
	"bytes"
	"crypto/sha256"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"net/http"
	"runtime"
	"strings"
	"unicode/utf8"
)

const (
	gridSize     = 5
	cellSize     = 32
	maxSeedRunes = 64
)

var inkColors = [...]color.RGBA{
	{0x21, 0x48, 0x9c, 0xff},
	{0x13, 0x61, 0x6a, 0xff},
	{0x42, 0x38, 0x87, 0xff},
	{0x26, 0x3d, 0x62, 0xff},
}

func GET(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Go-Version", runtime.Version())
	w.Header().Set("X-Go-Target", runtime.GOOS+"/"+runtime.GOARCH)

	seed := strings.TrimSpace(r.URL.Query().Get("seed"))
	if seed == "" || len(seed) > maxSeedRunes*utf8.UTFMax || !utf8.ValidString(seed) || utf8.RuneCountInString(seed) > maxSeedRunes {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		w.Write([]byte(`{"error":"invalid_seed"}`))
		return
	}

	var encoded bytes.Buffer
	if err := png.Encode(&encoded, render(seed)); err != nil {
		http.Error(w, http.StatusText(http.StatusInternalServerError), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Write(encoded.Bytes())
}

func render(seed string) *image.Paletted {
	hash := sha256.Sum256([]byte(seed))
	ink := inkColors[int(hash[len(hash)-1])%len(inkColors)]
	// A white ground, as the page frames the icon in a white tile in either colour scheme.
	palette := color.Palette{color.RGBA{0xff, 0xff, 0xff, 0xff}, ink}
	side := (gridSize + 2) * cellSize
	icon := image.NewPaletted(image.Rect(0, 0, side, side), palette)
	fill := image.NewUniform(ink)
	for y := 0; y < gridSize; y++ {
		for x := 0; x < gridSize; x++ {
			// Three samples per row define both halves. Always leave a mark at the center.
			sample := y*((gridSize+1)/2) + min(x, gridSize-1-x)
			center := x == gridSize/2 && y == gridSize/2
			if hash[sample]&1 == 0 && !center {
				continue
			}
			left, top := (x+1)*cellSize, (y+1)*cellSize
			draw.Draw(icon, image.Rect(left, top, left+cellSize, top+cellSize), fill, image.Point{}, draw.Src)
		}
	}
	return icon
}
