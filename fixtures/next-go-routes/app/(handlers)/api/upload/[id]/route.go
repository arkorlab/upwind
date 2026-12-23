package upload

import (
	"io"
	"net/http"
	"os"
)

func POST(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(1); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	file, _, err := r.FormFile("upload")
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	defer file.Close()
	if _, spilled := file.(*os.File); !spilled {
		http.Error(w, "expected a temporary file", http.StatusInternalServerError)
		return
	}
	io.Copy(w, file)
}
