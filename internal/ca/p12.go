package ca

import (
	"crypto"
	"crypto/rand"
	"crypto/x509"

	pkcs12 "software.sslmate.com/src/go-pkcs12"
)

// P12 bundles a key and its certificate (plus the CA certificate) into a PKCS#12 file.
//
// By default it uses the legacy encryption (3DES, SHA-1 MAC), the only format macOS
// Keychain and iOS import reliably. That is fine here because the password is long and
// random, and the file only carries the key to its device. modern selects AES-256 and
// SHA-256 (Firefox, Linux, Windows, recent macOS).
func P12(key crypto.PrivateKey, leaf, caCert *x509.Certificate, password string, modern bool) ([]byte, error) {
	enc := pkcs12.LegacyDES
	if modern {
		enc = pkcs12.Modern2023
	}
	return enc.Encode(key, leaf, []*x509.Certificate{caCert}, password)
}

// Password returns a random password for a PKCS#12 file: 24 characters from an
// alphabet without look-alikes (about 137 bits).
func Password() string {
	const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	return randomString(alphabet, 24)
}

func randomString(alphabet string, n int) string {
	out := make([]byte, n)
	max := 256 - (256 % len(alphabet))
	buf := make([]byte, 1)
	for i := 0; i < n; {
		if _, err := rand.Read(buf); err != nil {
			panic(err)
		}
		if int(buf[0]) >= max {
			continue
		}
		out[i] = alphabet[int(buf[0])%len(alphabet)]
		i++
	}
	return string(out)
}
