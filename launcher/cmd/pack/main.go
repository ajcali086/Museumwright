// pack: a folder into a deterministic zip (sorted, fixed times, normalised modes),
// so the same inputs give the same bytes.
package main

import (
	"archive/zip"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

func main() {
	if len(os.Args) != 3 {
		fmt.Fprintln(os.Stderr, "usage: pack <folder> <out.zip>")
		os.Exit(2)
	}
	root, out := os.Args[1], os.Args[2]
	var files []string
	filepath.Walk(root, func(p string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() {
			files = append(files, p)
		}
		return nil
	})
	sort.Strings(files)
	f, err := os.Create(out)
	if err != nil {
		panic(err)
	}
	defer f.Close()
	zw := zip.NewWriter(f)
	fixed := time.Date(2020, 1, 1, 0, 0, 0, 0, time.UTC)
	for _, p := range files {
		rel, _ := filepath.Rel(root, p)
		info, _ := os.Stat(p)
		h := &zip.FileHeader{Name: filepath.ToSlash(rel), Method: zip.Deflate, Modified: fixed}
		mode := os.FileMode(0o644)
		if info.Mode()&0o111 != 0 || strings.HasPrefix(h.Name, "museumwright-box") {
			mode = 0o755
		}
		h.SetMode(mode)
		w, err := zw.CreateHeader(h)
		if err != nil {
			panic(err)
		}
		src, _ := os.Open(p)
		io.Copy(w, src)
		src.Close()
	}
	if err := zw.Close(); err != nil {
		panic(err)
	}
}
