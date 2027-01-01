Object.assign(FIGS, {
crypto_hybrid:{ t:"Hybrid encryption: public-key agreement, then a fast symmetric cipher", cap:"The two sides never send the key. Each combines its own private key with the other's public key, gets the same shared secret, stretches it into a key with HKDF, and uses that key with AES-GCM for the bulk data.", svg:S("crypto1", 250, "Hybrid encryption flow with X25519, HKDF and AES-GCM",
  B(20, 30, 200, 60, "sp", ["Sender", "fresh X25519 key pair"]) +
  B(540, 30, 200, 60, "sp", ["Recipient", "long-term X25519 key pair"]) +
  A("crypto1", "M220 50 L540 50") + T(380, 42, "sender public key", "sm", "middle") +
  A("crypto1", "M540 72 L220 72") + T(380, 90, "recipient public key", "sm", "middle") +
  B(20, 130, 200, 50, "fill", ["shared secret", "private(A) x public(B)"]) +
  B(540, 130, 200, 50, "fill", ["same shared secret", "private(B) x public(A)"]) +
  A("crypto1", "M120 90 L120 130") + A("crypto1", "M640 90 L640 130") +
  B(250, 130, 260, 50, "st", ["HKDF-SHA256", "shared secret to 256-bit key"]) +
  A("crypto1", "M220 155 L250 155") + A("crypto1", "M540 155 L510 155", "ln") +
  B(250, 200, 260, 40, "okf", ["AES-256-GCM", "ciphertext + tag"]) +
  A("crypto1", "M380 180 L380 200")) },

crypto_chain:{ t:"A certificate chain of trust", cap:"Your system ships with root certificates. The root signs an intermediate, the intermediate signs the site's leaf certificate. The client checks every signature, the dates and the name, and only then trusts the leaf's public key.", svg:S("crypto2", 270, "Certificate chain from trusted root to leaf certificate",
  B(20, 20, 200, 60, "okf", ["Root CA", "self-signed, in trust store"]) +
  B(280, 20, 200, 60, "sp", ["Intermediate CA", "signed by the root"]) +
  B(540, 20, 200, 60, "sp", ["Leaf certificate", "example.com, signed by it"]) +
  A("crypto2", "M220 50 L280 50") + A("crypto2", "M480 50 L540 50") +
  T(250, 42, "signs", "sm", "middle") + T(510, 42, "signs", "sm", "middle") +
  B(20, 120, 720, 40, "fill", ["The server sends leaf + intermediate; the root is already on the client"], false) +
  T(30, 195, "Checks the client runs:", "b") +
  T(30, 218, "1. each signature verifies with the issuer's public key   2. dates are valid   3. name matches a SAN entry", "sm") +
  T(30, 240, "4. CA flag and key usage allow this use   5. not revoked   6. (browsers) carries valid SCTs from CT logs", "sm")) },

crypto_tls13:{ t:"TLS 1.3 handshake: one round trip", cap:"The client guesses the key exchange and sends its share immediately. After the ServerHello everything is encrypted. The server proves who it is with Certificate, CertificateVerify and Finished.", svg:S("crypto3", 390, "TLS 1.3 handshake message flow between client and server",
  B(40, 15, 140, 36, "sp", ["Client"]) + B(580, 15, 140, 36, "sp", ["Server"]) +
  A("crypto3", "M110 51 L110 375", "dash") + A("crypto3", "M650 51 L650 375", "dash") +
  A("crypto3", "M110 90 L650 90", "acc") + T(380, 82, "ClientHello: versions, ciphers, key_share, server_name", "sm", "middle") +
  A("crypto3", "M650 125 L110 125", "acc") + T(380, 117, "ServerHello: chosen cipher, server key_share", "sm", "middle") +
  T(380, 146, "both now hold the handshake keys; the rest is encrypted", "tK", "middle") +
  A("crypto3", "M650 175 L110 175") + T(380, 167, "EncryptedExtensions", "sm", "middle") +
  A("crypto3", "M650 205 L110 205") + T(380, 197, "Certificate (chain)", "sm", "middle") +
  A("crypto3", "M650 235 L110 235") + T(380, 227, "CertificateVerify (signature over the transcript)", "sm", "middle") +
  A("crypto3", "M650 265 L110 265") + T(380, 257, "Finished (MAC over the transcript)", "sm", "middle") +
  A("crypto3", "M110 300 L650 300") + T(380, 292, "Finished (client's MAC)", "sm", "middle") +
  A("crypto3", "M110 340 L650 340", "acc") + T(380, 332, "application data, protected with the traffic keys", "sm", "middle") +
  T(380, 372, "the first request can go out after 1 round trip", "tK", "middle")) },

crypto_envelope:{ t:"Envelope encryption with a KMS", cap:"A fresh data key encrypts each piece of data locally. The KMS holds the key-encryption key and only wraps and unwraps small data keys. Rotating the key-encryption key means re-wrapping data keys, not re-encrypting the data.", svg:S("crypto4", 270, "Envelope encryption: data key wrapped by a key-encryption key in a KMS",
  B(20, 30, 170, 60, "sp", ["Your application", "plaintext data"]) +
  B(290, 20, 180, 50, "fill", ["1. new data key (DEK)", "random, 256-bit"]) +
  B(290, 100, 180, 50, "st", ["2. encrypt data", "AES-GCM with the DEK"]) +
  B(570, 20, 170, 60, "okf", ["KMS / HSM", "holds the KEK"]) +
  A("crypto4", "M190 55 L290 45") + A("crypto4", "M380 70 L380 100") +
  A("crypto4", "M470 40 L570 40") + T(520, 32, "wrap DEK", "sm", "middle") +
  A("crypto4", "M570 64 L470 64") + T(520, 88, "wrapped DEK", "sm", "middle") +
  B(20, 190, 720, 60, "box", ["Stored together: ciphertext + wrapped DEK + KEK id (no plaintext key anywhere)", "To read: send the wrapped DEK to the KMS (access checked and logged), get the DEK back, decrypt locally"], false) +
  A("crypto4", "M380 150 L380 190")) },
});
