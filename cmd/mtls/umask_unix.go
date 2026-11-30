//go:build unix

package main

import "syscall"

// Files mtls creates (the database, its WAL, issued .p12 files) are private.
func init() { syscall.Umask(0o077) }
