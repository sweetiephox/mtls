//go:build !unix

package main

// checkOwner is a Unix concern (a CLI run as root leaving files the server can't open).
func checkOwner(string) error { return nil }
