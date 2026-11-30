package ca

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"errors"
	"testing"

	pkcs12 "software.sslmate.com/src/go-pkcs12"
)

func TestCreateLoadIssue(t *testing.T) {
	dir := t.TempDir()
	if _, err := Create(dir, "Test CA", 30, "a long passphrase"); err != nil {
		t.Fatal(err)
	}
	if _, err := Create(dir, "Test CA", 30, "a long passphrase"); err == nil {
		t.Fatal("overwrote an existing CA")
	}
	if _, err := Load(dir, "wrong"); !errors.Is(err, ErrPassphrase) {
		t.Fatalf("wrong passphrase: %v", err)
	}
	c, err := Load(dir, "a long passphrase")
	if err != nil {
		t.Fatal(err)
	}

	// A CSR contributes only its public key.
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	der, _ := x509.CreateCertificateRequest(rand.Reader, &x509.CertificateRequest{
		Subject: pkix.Name{CommonName: "root"}, DNSNames: []string{"evil.example"},
	}, key)
	pub, err := ParseCSR(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE REQUEST", Bytes: der}))
	if err != nil {
		t.Fatal(err)
	}
	leaf, err := c.Issue("alice", pub, 365)
	if err != nil {
		t.Fatal(err)
	}
	if leaf.Cert.Subject.CommonName != "alice" || len(leaf.Cert.DNSNames) != 0 || leaf.Cert.IsCA {
		t.Fatalf("leaf = %+v", leaf.Cert.Subject)
	}
	if leaf.Cert.NotAfter.After(c.Cert.NotAfter) {
		t.Fatal("leaf outlives the CA")
	}
	pool := x509.NewCertPool()
	pool.AddCert(c.Cert)
	if _, err := leaf.Cert.Verify(x509.VerifyOptions{Roots: pool, KeyUsages: []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth}}); err != nil {
		t.Fatal(err)
	}
	if _, err := c.Issue("alice", pub, 0); err == nil {
		t.Fatal("0 days accepted")
	}

	for _, modern := range []bool{false, true} {
		k, _ := NewKey()
		l, _ := c.Issue("bob", k.Public(), 1)
		pw := Password()
		b, err := P12(k, l.Cert, c.Cert, pw, modern)
		if err != nil {
			t.Fatal(err)
		}
		_, got, _, err := pkcs12.DecodeChain(b, pw)
		if err != nil || got.SerialNumber.Cmp(l.Cert.SerialNumber) != 0 {
			t.Fatalf("p12 (modern=%v): %v", modern, err)
		}
	}
}
