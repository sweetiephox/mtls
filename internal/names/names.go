// Package names validates user and group names.
//
// Both are 1–64 characters of A–Z, a–z, 0–9 and '-', starting with a letter or digit.
// That keeps them safe in HTTP headers, in the comma-separated groups header, in
// certificate subjects and on a command line (no leading '-').
package names

import (
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
)

// MaxLen is the longest allowed user or group name.
const MaxLen = 64

var re = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9-]*$`)

// Root is the built-in user created by `mtls init`. It cannot be deleted and always
// stays in Sudo.
const Root = "root"

// Sudo is the group whose members administer users and certificates.
const Sudo = "sudo"

// ErrInvalid is wrapped by every validation error.
var ErrInvalid = errors.New("invalid name")

// Valid reports whether s is an allowed user or group name.
func Valid(s string) bool {
	return len(s) > 0 && len(s) <= MaxLen && re.MatchString(s)
}

// Check returns an error naming what kind of name s was meant to be.
func Check(kind, s string) error {
	if !Valid(s) {
		return fmt.Errorf("%w: %s %q: use 1-%d characters of A-Z, a-z, 0-9 and '-', starting with a letter or digit", ErrInvalid, kind, s, MaxLen)
	}
	return nil
}

// ParseGroups splits a comma-separated list, validates each group and returns them
// deduplicated (case-insensitively, first spelling wins) and sorted. An empty string
// is an empty list.
func ParseGroups(s string) ([]string, error) {
	if strings.TrimSpace(s) == "" {
		return []string{}, nil
	}
	return NormalizeGroups(strings.Split(s, ","))
}

// NormalizeGroups validates, trims, deduplicates and sorts a list of groups.
func NormalizeGroups(in []string) ([]string, error) {
	seen := map[string]bool{}
	out := []string{}
	for _, g := range in {
		g = strings.TrimSpace(g)
		if err := Check("group", g); err != nil {
			return nil, err
		}
		k := strings.ToLower(g)
		if seen[k] {
			continue
		}
		seen[k] = true
		out = append(out, g)
	}
	slices.SortFunc(out, func(a, b string) int { return strings.Compare(strings.ToLower(a), strings.ToLower(b)) })
	return out, nil
}

// HasGroup reports whether groups contains g (case-insensitively).
func HasGroup(groups []string, g string) bool {
	return slices.ContainsFunc(groups, func(x string) bool { return strings.EqualFold(x, g) })
}
