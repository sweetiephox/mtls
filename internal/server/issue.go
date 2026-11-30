package server

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/sweetiephox/mtls/internal/ca"
	"github.com/sweetiephox/mtls/internal/names"
	"github.com/sweetiephox/mtls/internal/store"
)

// ErrBadRequest marks a caller mistake (a bad CSR, a bad validity).
var ErrBadRequest = errors.New("bad request")

// Issued is a freshly issued certificate: either a PKCS#12 bundle with its one-time
// password (server-generated key) or just the certificate (CSR).
type Issued struct {
	Cert     store.Cert
	P12      []byte
	Password string
	Filename string
}

// Issue signs a certificate for username and records it. With a CSR only the CSR's
// public key is used and no private key ever exists here; without one, a key is made,
// bundled into a PKCS#12 file with a random password, and forgotten.
// withCSR says a CSR was supplied (even an empty one, which is then an error): the mode
// never silently switches to a server-made key.
func Issue(ctx context.Context, st *store.Store, c *ca.CA, actor store.Actor, username, label string, days int, withCSR bool, csrPEM []byte, modern bool) (*Issued, error) {
	u, err := st.User(ctx, username)
	if err != nil {
		return nil, err
	}
	if label != "" {
		if err := names.Check("label", label); err != nil {
			return nil, err
		}
	}
	if days == 0 {
		days = defaultDays
	}
	if days < 1 || days > ca.MaxLeafDays {
		return nil, fmt.Errorf("%w: validity must be 1-%d days", ErrBadRequest, ca.MaxLeafDays)
	}
	base := u.Name
	if label != "" {
		base += "-" + label
	}
	if withCSR {
		pub, err := ca.ParseCSR(csrPEM)
		if err != nil {
			return nil, fmt.Errorf("%w: %v", ErrBadRequest, err)
		}
		leaf, err := c.Issue(u.Name, pub, days)
		if err != nil {
			return nil, fmt.Errorf("%w: %v", ErrBadRequest, err)
		}
		rec, err := record(ctx, st, actor, u.Name, label, leaf)
		if err != nil {
			return nil, err
		}
		return &Issued{Cert: rec, Filename: base + "-" + rec.Serial[:8] + ".crt"}, nil
	}
	key, err := ca.NewKey()
	if err != nil {
		return nil, err
	}
	leaf, err := c.Issue(u.Name, key.Public(), days)
	if err != nil {
		return nil, err
	}
	password := ca.Password()
	p12, err := ca.P12(key, leaf.Cert, c.Cert, password, modern)
	if err != nil {
		return nil, err
	}
	rec, err := record(ctx, st, actor, u.Name, label, leaf)
	if err != nil {
		return nil, err
	}
	return &Issued{Cert: rec, P12: p12, Password: password, Filename: base + "-" + rec.Serial[:8] + ".p12"}, nil
}

func record(ctx context.Context, st *store.Store, actor store.Actor, username, label string, leaf *ca.Leaf) (store.Cert, error) {
	return st.AddCert(ctx, actor, username, store.NewCert{
		Serial:      leaf.Serial,
		Fingerprint: leaf.Fingerprint,
		Label:       label,
		PEM:         string(leaf.PEM),
		NotBefore:   leaf.Cert.NotBefore,
		NotAfter:    leaf.Cert.NotAfter,
	})
}

func sortGroups(g []group) {
	slices.SortFunc(g, func(a, b group) int { return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)) })
}
