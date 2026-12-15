// Museumwright's launcher: the one file the owner double-clicks.
//
// It carries (embedded) a pinned Node, the app's source and, on Windows,
// Git. On first run it unpacks them to the program cache (never next to
// itself, never into the collection), then runs the app. The app is the very
// same code `mw desk` runs; the launcher adds nothing to it and decides
// nothing about the collection.
package main

import (
	"archive/zip"
	"bytes"
	_ "embed"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
)

//go:embed payload.zip
var payload []byte

// Stamped by the build (-ldflags -X).
var (
	version   = "dev"
	build     = "unknown"
	payloadID = "dev"
)

func appDir() string {
	if d := os.Getenv("MW_APP_DIR"); d != "" {
		return d
	}
	home, _ := os.UserHomeDir()
	switch runtime.GOOS {
	case "windows":
		base := os.Getenv("LOCALAPPDATA")
		if base == "" {
			base = filepath.Join(home, "AppData", "Local")
		}
		return filepath.Join(base, "Museumwright")
	case "darwin":
		return filepath.Join(home, "Library", "Application Support", "Museumwright")
	}
	base := os.Getenv("XDG_DATA_HOME")
	if base == "" {
		base = filepath.Join(home, ".local", "share")
	}
	return filepath.Join(base, "museumwright")
}

func boxName() string {
	if runtime.GOOS == "windows" {
		return "museumwright-box.exe"
	}
	return "museumwright-box"
}

// unpack puts the payload in <app dir>/runtime/<id>, whole or not at all.
func unpack(dest string) error {
	if _, err := os.Stat(filepath.Join(dest, ".complete")); err == nil {
		return nil
	}
	zr, err := zip.NewReader(bytes.NewReader(payload), int64(len(payload)))
	if err != nil {
		return err
	}
	tmp := dest + ".partial"
	os.RemoveAll(tmp)
	if err := os.MkdirAll(tmp, 0o755); err != nil {
		return err
	}
	for _, f := range zr.File {
		target := filepath.Join(tmp, filepath.FromSlash(f.Name))
		if !strings.HasPrefix(target, filepath.Clean(tmp)+string(os.PathSeparator)) {
			return fmt.Errorf("the program file holds a path it should not")
		}
		if f.FileInfo().IsDir() {
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		src, err := f.Open()
		if err != nil {
			return err
		}
		out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, f.Mode()|0o600)
		if err != nil {
			src.Close()
			return err
		}
		_, err = io.Copy(out, src)
		src.Close()
		if cerr := out.Close(); err == nil {
			err = cerr
		}
		if err != nil {
			return err
		}
	}
	if err := os.WriteFile(filepath.Join(tmp, ".complete"), []byte(payloadID), 0o644); err != nil {
		return err
	}
	os.RemoveAll(dest)
	return os.Rename(tmp, dest)
}

// older runtimes are cleared once a newer one is complete (a locked one is left).
func tidy(root, keep string) {
	entries, _ := os.ReadDir(root)
	for _, e := range entries {
		if e.Name() != keep {
			os.RemoveAll(filepath.Join(root, e.Name()))
		}
	}
}

func fail(msg string, err error) {
	fmt.Fprintf(os.Stderr, "\nMuseumwright couldn't start.\n  %s\n", msg)
	if err != nil {
		fmt.Fprintf(os.Stderr, "  (%v)\n", err)
	}
	fmt.Fprintf(os.Stderr, "  Nothing in your collection was changed.\n")
	if runtime.GOOS == "windows" {
		fmt.Fprintf(os.Stderr, "\nPress Enter to close this window.")
		fmt.Scanln()
	}
	os.Exit(1)
}

func main() {
	args := os.Args[1:]
	if len(args) == 1 && (args[0] == "--version" || args[0] == "-v") {
		fmt.Printf("Museumwright %s (build %s)\n", version, build)
		return
	}
	exe, _ := os.Executable()
	rt := filepath.Join(appDir(), "runtime")
	dest := filepath.Join(rt, payloadID)
	if err := os.MkdirAll(rt, 0o755); err != nil {
		fail("It can't write to its program folder:\n  "+rt+"\n  Free some space, or check that the folder isn't read-only.", err)
	}
	if err := unpack(dest); err != nil {
		fail("It couldn't unpack its program files into:\n  "+rt+"\n  Free some space and try again.", err)
	}
	tidy(rt, payloadID)

	uninstall := len(args) > 0 && args[0] == "--uninstall"
	yes := false
	if uninstall {
		for _, a := range args[1:] {
			if a == "--yes" {
				yes = true
			}
		}
		args = []string{"--print-data"}
	}

	node := filepath.Join(dest, boxName())
	cmdArgs := append([]string{"--experimental-strip-types", "--no-warnings=ExperimentalWarning", filepath.Join(dest, "app", "src", "cli.ts"), "app"}, args...)
	cmd := exec.Command(node, cmdArgs...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	path := os.Getenv("PATH")
	for _, g := range []string{"cmd", filepath.Join("mingw64", "bin"), filepath.Join("usr", "bin")} {
		if d := filepath.Join(dest, "git", g); dirExists(d) {
			path = d + string(os.PathListSeparator) + path
		}
	}
	cmd.Env = append(os.Environ(), "PATH="+path, "MW_LAUNCHER_EXE="+exe, "MW_RUNTIME_DIR="+dest)
	if err := cmd.Start(); err != nil {
		fail("It couldn't start its program.", err)
	}
	sig := make(chan os.Signal, 4)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	go func() {
		for s := range sig {
			// The app handles the signal itself (it saves and says so); this just passes it on.
			if cmd.Process != nil && runtime.GOOS != "windows" {
				cmd.Process.Signal(s)
			}
		}
	}()
	err := cmd.Wait()
	code := 0
	if err != nil {
		if ee, ok := err.(*exec.ExitError); ok {
			code = ee.ExitCode()
		} else {
			code = 1
		}
	}
	if uninstall {
		fmt.Printf("\nTo remove Museumwright:\n  1. Delete this file: %s\n", exe)
		if yes {
			os.RemoveAll(rt)
			fmt.Printf("  2. Its program cache was just deleted: %s\n", rt)
		} else {
			fmt.Printf("  2. Optionally delete its program cache (rerun with --uninstall --yes to do it): %s\n", rt)
		}
		fmt.Printf("\nYour collection, backups, passcode and recovery code are NOT touched by removing the program.\n")
	}
	if code != 0 && runtime.GOOS == "windows" {
		fmt.Fprintf(os.Stderr, "\nPress Enter to close this window.")
		fmt.Scanln()
	}
	os.Exit(code)
}

func dirExists(p string) bool {
	st, err := os.Stat(p)
	return err == nil && st.IsDir()
}
