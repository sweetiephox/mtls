//go:build unix

package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/user"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
)

// checkOwner keeps the data directory usable by the server: every command must run as
// the user that owns it. Run as root, the CLI would otherwise leave files (the database,
// its WAL) that the server, running as that user, can't open.
func checkOwner(dir string) error {
	fi, err := os.Stat(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return nil // init creates it, owned by whoever runs init
	}
	if err != nil {
		return err
	}
	uid := os.Geteuid()
	if owner, ok := uidOf(fi); ok && owner != uid {
		return fmt.Errorf("%s belongs to %s, but this runs as %s: run mtls as the owner (sudo -u %[2]s mtls ...)",
			dir, userName(owner), userName(uid))
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	var foreign []string
	for _, e := range entries {
		if fi, err := e.Info(); err == nil {
			if owner, ok := uidOf(fi); ok && owner != uid {
				foreign = append(foreign, e.Name()+" ("+userName(owner)+")")
			}
		}
	}
	if len(foreign) > 0 {
		return fmt.Errorf("files in %s belong to another user: %s; give them back with chown -R %s %s",
			dir, strings.Join(foreign, ", "), userName(uid), filepath.Clean(dir))
	}
	return nil
}

func uidOf(fi fs.FileInfo) (int, bool) {
	st, ok := fi.Sys().(*syscall.Stat_t)
	if !ok {
		return 0, false
	}
	return int(st.Uid), true
}

func userName(uid int) string {
	if u, err := user.LookupId(strconv.Itoa(uid)); err == nil {
		return u.Username
	}
	return strconv.Itoa(uid)
}
