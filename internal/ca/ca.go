// Package ca holds the certificate authority: creating it, keeping its private key
// encrypted at rest, and signing client certificates.
//
// On disk (in the data directory):
//
//	ca.crt      the CA certificate (public, PEM)
//	ca.key.age  the CA private key (PKCS#8 PEM), encrypted with age using a passphrase
//	            (scrypt); `age -d ca.key.age` decrypts it by hand if ever needed.
package ca

import (
	"bytes"
	"crypto"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/hex"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"math/big"
	"os"
	"path/filepath"
	"time"

	"filippo.io/age"
)

const (
	CertFile = "ca.crt"
	KeyFile  = "ca.key.age"
)

// MaxLeafDays is the longest a client certificate may be valid.
const MaxLeafDays = 825

// CA is a loaded certificate authority. Key is nil when only the public part is loaded.
type CA struct {
	Cert *x509.Certificate
	PEM  []byte
	Key  crypto.Signer
}

// Create makes a new self-signed CA (ECDSA P-384, valid for days) and writes it to dir,
// encrypting the key with passphrase. It refuses to overwrite an existing CA.
func Create(dir, commonName string, days int, passphrase string) (*CA, error) {
	if passphrase == "" {
		return nil, errors.New("empty passphrase")
	}
	if days < 1 {
		return nil, errors.New("the CA must be valid for at least one day")
	}
	for _, f := range []string{CertFile, KeyFile} {
		if _, err := os.Stat(filepath.Join(dir, f)); err == nil {
			return nil, fmt.Errorf("%s already exists", filepath.Join(dir, f))
		}
	}
	key, err := ecdsa.GenerateKey(elliptic.P384(), rand.Reader)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	tmpl := &x509.Certificate{
		SerialNumber:          randomSerial(),
		Subject:               pkix.Name{CommonName: commonName},
		NotBefore:             now.Add(-5 * time.Minute),
		NotAfter:              now.AddDate(0, 0, days),
		KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageCRLSign,
		BasicConstraintsValid: true,
		IsCA:                  true,
		MaxPathLen:            0,
		MaxPathLenZero:        true,
		SubjectKeyId:          keyID(&key.PublicKey),
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		return nil, err
	}
	cert, err := x509.ParseCertificate(der)
	if err != nil {
		return nil, err
	}
	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	keyDER, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		return nil, err
	}
	keyPEM := pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: keyDER})
	enc, err := encrypt(keyPEM, passphrase)
	clear(keyPEM)
	clear(keyDER)
	if err != nil {
		return nil, err
	}
	if err := writeNew(filepath.Join(dir, KeyFile), enc, 0o600); err != nil {
		return nil, err
	}
	if err := writeNew(filepath.Join(dir, CertFile), certPEM, 0o644); err != nil {
		return nil, err
	}
	return &CA{Cert: cert, PEM: certPEM, Key: key}, nil
}

// LoadPublic loads only the CA certificate.
func LoadPublic(dir string) (*CA, error) {
	certPEM, err := os.ReadFile(filepath.Join(dir, CertFile))
	if err != nil {
		return nil, err
	}
	block, _ := pem.Decode(certPEM)
	if block == nil || block.Type != "CERTIFICATE" {
		return nil, fmt.Errorf("%s: not a PEM certificate", CertFile)
	}
	cert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return nil, err
	}
	if !cert.BasicConstraintsValid || !cert.IsCA || cert.KeyUsage&x509.KeyUsageCertSign == 0 {
		return nil, fmt.Errorf("%s is not a CA certificate (basic constraints / key usage)", CertFile)
	}
	return &CA{Cert: cert, PEM: certPEM}, nil
}

// Load loads the CA and decrypts its key with passphrase.
func Load(dir, passphrase string) (*CA, error) {
	c, err := LoadPublic(dir)
	if err != nil {
		return nil, err
	}
	enc, err := os.ReadFile(filepath.Join(dir, KeyFile))
	if err != nil {
		return nil, err
	}
	keyPEM, err := decrypt(enc, passphrase)
	if err != nil {
		return nil, err
	}
	defer clear(keyPEM)
	block, _ := pem.Decode(keyPEM)
	if block == nil {
		return nil, errors.New("CA key: not PEM")
	}
	defer clear(block.Bytes)
	k, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, err
	}
	signer, ok := k.(crypto.Signer)
	if !ok {
		return nil, errors.New("CA key: not a signing key")
	}
	pub, ok := signer.Public().(interface{ Equal(crypto.PublicKey) bool })
	if !ok || !pub.Equal(c.Cert.PublicKey) {
		return nil, errors.New("CA key does not match ca.crt")
	}
	c.Key = signer
	return c, nil
}

// Leaf is a signed client certificate.
type Leaf struct {
	Cert        *x509.Certificate
	PEM         []byte
	Serial      string // lowercase hex
	Fingerprint string // SHA-256 of the DER, lowercase hex
}

// Issue signs a client certificate for username with the given public key, valid for
// days (capped by the CA's own expiry). Only the public key is taken from the caller:
// subject, SANs and extensions are always set here.
func (c *CA) Issue(username string, pub crypto.PublicKey, days int) (*Leaf, error) {
	if c.Key == nil {
		return nil, errors.New("CA key is not loaded")
	}
	if days < 1 || days > MaxLeafDays {
		return nil, fmt.Errorf("validity must be 1-%d days", MaxLeafDays)
	}
	if err := checkPublicKey(pub); err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	// NotBefore is backdated for clock skew; the whole interval, not just what is left
	// of it, stays within days.
	notBefore := now.Add(-5 * time.Minute)
	notAfter := notBefore.AddDate(0, 0, days)
	if notAfter.After(c.Cert.NotAfter) {
		notAfter = c.Cert.NotAfter
	}
	if !notAfter.After(now) {
		return nil, errors.New("the CA has expired")
	}
	tmpl := &x509.Certificate{
		SerialNumber:          randomSerial(),
		Subject:               pkix.Name{CommonName: username},
		NotBefore:             notBefore,
		NotAfter:              notAfter,
		KeyUsage:              x509.KeyUsageDigitalSignature,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth},
		BasicConstraintsValid: true,
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, c.Cert, pub, c.Key)
	if err != nil {
		return nil, err
	}
	cert, err := x509.ParseCertificate(der)
	if err != nil {
		return nil, err
	}
	return &Leaf{
		Cert:        cert,
		PEM:         pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}),
		Serial:      hex.EncodeToString(cert.SerialNumber.Bytes()),
		Fingerprint: Fingerprint(der),
	}, nil
}

// NewKey makes a key for a client certificate generated on the server (ECDSA P-256).
func NewKey() (*ecdsa.PrivateKey, error) {
	return ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
}

// ParseCSR parses a PEM certificate request, checks its signature and returns only
// its public key.
func ParseCSR(csrPEM []byte) (crypto.PublicKey, error) {
	block, _ := pem.Decode(csrPEM)
	if block == nil || block.Type != "CERTIFICATE REQUEST" {
		return nil, errors.New("not a PEM certificate request")
	}
	csr, err := x509.ParseCertificateRequest(block.Bytes)
	if err != nil {
		return nil, err
	}
	if err := csr.CheckSignature(); err != nil {
		return nil, fmt.Errorf("certificate request signature: %w", err)
	}
	return csr.PublicKey, nil
}

// Fingerprint is the lowercase hex SHA-256 of a certificate's DER bytes, the identity
// Caddy matches on.
func Fingerprint(der []byte) string {
	sum := sha256.Sum256(der)
	return hex.EncodeToString(sum[:])
}

func checkPublicKey(pub crypto.PublicKey) error {
	switch k := pub.(type) {
	case *ecdsa.PublicKey:
		switch k.Curve {
		case elliptic.P256(), elliptic.P384(), elliptic.P521():
			return nil
		}
		return errors.New("unsupported EC curve")
	case *rsa.PublicKey:
		if k.N.BitLen() < 2048 {
			return errors.New("RSA keys must be at least 2048 bits")
		}
		return nil
	case ed25519.PublicKey:
		return nil
	default:
		return errors.New("unsupported public key type")
	}
}

func randomSerial() *big.Int {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	b[0] &= 0x7f // positive
	b[0] |= 0x40 // never shorter than 16 bytes, so serials print at a fixed width
	return new(big.Int).SetBytes(b)
}

func keyID(pub *ecdsa.PublicKey) []byte {
	der, _ := x509.MarshalPKIXPublicKey(pub)
	sum := sha256.Sum256(der)
	return sum[:20]
}

func encrypt(plain []byte, passphrase string) ([]byte, error) {
	r, err := age.NewScryptRecipient(passphrase)
	if err != nil {
		return nil, err
	}
	var buf bytes.Buffer
	w, err := age.Encrypt(&buf, r)
	if err != nil {
		return nil, err
	}
	if _, err := w.Write(plain); err != nil {
		return nil, err
	}
	if err := w.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// ErrPassphrase is returned when the passphrase doesn't decrypt the CA key.
var ErrPassphrase = errors.New("wrong passphrase")

func decrypt(enc []byte, passphrase string) ([]byte, error) {
	id, err := age.NewScryptIdentity(passphrase)
	if err != nil {
		return nil, err
	}
	r, err := age.Decrypt(bytes.NewReader(enc), id)
	if err != nil {
		var noMatch *age.NoIdentityMatchError
		if errors.As(err, &noMatch) {
			return nil, ErrPassphrase
		}
		return nil, fmt.Errorf("decrypting CA key: %w", err)
	}
	return io.ReadAll(r)
}

func writeNew(path string, data []byte, mode os.FileMode) error {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
	if err != nil {
		return err
	}
	if _, err := f.Write(data); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}
